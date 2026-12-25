/**
 * planning#1498 — the history of the ONE consumable is read before the text is
 * built, bounded, and never costs the send: an error, a missing series or a
 * slow answer falls back to the episode's own facts and says why, tagged with
 * the device. The preview and the test show the same text.
 */
import { DeviceType, NcRuleInputSchema, type NcRule } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { NcOpenAlert } from '../../alerts/open-alert.js'
import { makeRecordingLogger } from '../../__tests__/device-prune-harness.js'
import { makeNcRecords } from '../../__tests__/support/nc-test-deps.js'
import type { NcDeviceIdentity } from '../../device-directory.js'
import { incomingFromProviderConsumableBand } from '../../event-intake.js'
import type { NcRuleSubject } from '../../rule-engine.js'
import { NcTextCatalog } from '../../text-catalog.js'
import type { NcLevelSeries } from '../consumable-history.js'
import {
  type NcConsumableLevelQuery,
  NcStateSummaryService,
  type NcStateSummaryServiceDeps,
} from '../state-summary-service.js'

const NOW = Date.UTC(2026, 11, 23, 12, 0)
const H = 3_600_000
const DEVICE: NcDeviceIdentity = {
  deviceId: 5357,
  type: DeviceType.Sensor,
  name: 'Fontanella',
  isCamera: false,
}

function alertOf(deviceId: number, key: string): NcOpenAlert {
  const subject = incomingFromProviderConsumableBand({
    facts: { eventId: 'x', timestamp: NOW, category: 'test', data: {} },
    deviceId,
    band: 'low',
    item: { key, label: key, form: 'tank' },
    attention: 'low',
    identity: { ...DEVICE, deviceId },
  }).subject.systemEvent
  if (subject === undefined) throw new Error('no subject')
  return {
    family: 'consumable',
    since: NOW - 28 * H,
    subject,
    measured: false,
    reading: { level: 0.1, status: null },
  }
}

const RULE: NcRule = {
  ...NcRuleInputSchema.parse({
    name: 'Fontanella',
    delivery: 'system-event',
    conditions: {
      systemEvent: {
        kinds: ['device-consumable-low'],
        deviceIds: [5357],
        consumableKeys: ['water'],
      },
    },
    targets: [{ targetId: 't' }],
  }),
  id: 'r1',
  createdBy: 'admin',
  createdAt: 0,
  updatedAt: 0,
  enabled: true,
  disabledTargetIds: [],
}

/** Falling 60 → 2.4 → 0.1, then refilled a few days before: the shape of real data. */
const EMPTY_AT = NOW - 15 * H
const SERIES: NcLevelSeries = {
  before: null,
  samples: [
    { t: NOW - 120 * H, value: 4 },
    { t: NOW - 119 * H, value: 100 },
    { t: NOW - 20 * H, value: 2.4 },
    { t: EMPTY_AT, value: 0.1 },
  ],
}
const FALLBACK = 'Serbatoio vuoto, segnalato da ieri alle 08:00.'
const WITH_HISTORY = /^Serbatoio vuoto da (ieri|oggi) alle \d\d:\d\d\. Ultimo riempimento (.+)\.$/

function build(
  over: Partial<NcStateSummaryServiceDeps>,
  alerts: readonly NcOpenAlert[] = [alertOf(5357, 'water')],
) {
  const sent: NcRuleSubject[] = []
  const log = makeRecordingLogger()
  const service = new NcStateSummaryService({
    records: makeNcRecords().records,
    logger: log.logger,
    now: () => NOW,
    scheduleSite: () => ({ lat: 0, lon: 0, timeZone: 'UTC' }),
    rules: () => [RULE],
    alerts: () => alerts,
    liveness: () => [],
    lookup: (id) => (id === 5357 ? DEVICE : { ...DEVICE, deviceId: id, name: 'Altro' }),
    devicesAnswered: () => true,
    livenessHoldoffMs: 0,
    isMuted: () => false,
    texts: () => new NcTextCatalog({ language: 'it' }),
    enqueue: async (_rule, subject) => {
      sent.push(subject)
      return { inserted: 1, rows: [], targetIds: ['t'] }
    },
    ...over,
  })
  return { service, sent, log }
}

const sentenceOf = (subject: NcRuleSubject | undefined): string | undefined =>
  subject?.systemEvent?.textParams?.['summaryText']

describe('the history of one consumable', () => {
  it('words the moment it ran out and the last refill, in the preview and in the test alike', async () => {
    const reads: NcConsumableLevelQuery[] = []
    const { service, sent } = build({
      readConsumableLevels: async (query) => {
        reads.push(query)
        return query.resolution === 'raw'
          ? { before: null, samples: SERIES.samples.filter((s) => s.t >= query.fromMs) }
          : SERIES
      },
    })
    const preview = await service.preview(RULE)
    await service.test(RULE)
    expect(preview.text).toMatch(WITH_HISTORY)
    expect(sentenceOf(sent[0])).toBe(preview.text)
    // One item is a sentence with its history, not a list of one.
    expect(sent[0]?.content).toBeUndefined()
    expect(preview.rows?.[0]?.text).toBe(preview.text)
    // The hourly read goes further back for a refill older than the raw window.
    expect(reads.map((query) => query.resolution).toSorted()).toEqual(['1h', '1h', 'raw', 'raw'])
    expect(reads.every((query) => query.deviceId === 5357 && query.itemKey === 'water')).toBe(true)
  })

  it('an unreadable history is a log line with the device, and the sentence falls back', async () => {
    const { service, sent, log } = build({
      readConsumableLevels: async () => {
        throw new Error('history is down')
      },
    })
    const preview = await service.preview(RULE)
    expect(preview.text).toBe(FALLBACK)
    await service.test(RULE)
    expect(sentenceOf(sent[0])).toBe(preview.text)
    const warn = log.lines.find((line) => line.message.includes('level history read failed'))
    expect(warn?.level).toBe('warn')
    expect(warn?.tags).toEqual({ deviceId: 5357 })
  })

  it('a device without the series falls back, without noise above debug', async () => {
    const { service, log } = build({ readConsumableLevels: async () => null })
    expect((await service.preview(RULE)).text).toBe(FALLBACK)
    expect(log.lines.filter((line) => line.level === 'warn')).toEqual([])
  })

  it('a slow answer never delays past the bound: worded without it, and said so', async () => {
    const never = vi.fn(() => new Promise<NcLevelSeries | null>(() => undefined))
    const { service, log } = build({ readConsumableLevels: never, historyTimeoutMs: 30 })
    const started = Date.now()
    const preview = await service.preview(RULE)
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(preview.text).toBe(FALLBACK)
    const warn = log.lines.find((line) => line.message.includes('too slow'))
    expect(warn?.tags).toEqual({ deviceId: 5357 })
  })

  it('no history port at all words the episode', async () => {
    const { service } = build({})
    expect((await service.preview(RULE)).text).toBe(FALLBACK)
  })

  it('two items read no history and keep the overview', async () => {
    const read = vi.fn(async () => SERIES)
    const rule: NcRule = {
      ...RULE,
      conditions: { systemEvent: { kinds: ['device-consumable-low'] } },
    }
    const { service } = build({ readConsumableLevels: read, rules: () => [rule] }, [
      alertOf(5357, 'water'),
      alertOf(4385, 'cleanWater'),
    ])
    const preview = await service.preview(rule)
    expect(read).not.toHaveBeenCalled()
    expect(preview.text).toContain('Consumabili:\n')
  })
})
