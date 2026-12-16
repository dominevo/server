/**
 * planning#1256 — `{{item}}` of a scheduled state summary: the localized names
 * of the items it covers, comma-joined, de-duplicated, in the order the summary
 * lists them. An instant send keeps its one item.
 */
import { DeviceType, NcRuleInputSchema, type NcRule, type NcRuleInput } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { NcOpenAlert } from '../../alerts/open-alert.js'
import type { NcDeviceIdentity } from '../../device-directory.js'
import {
  incomingFromBatteryBand,
  incomingFromProviderConsumableBand,
  type NcSystemEventFacts,
} from '../../event-intake.js'
import { buildTemplateVars } from '../../dispatcher.js'
import type { NcOutboxEntry } from '../../outbox.js'
import { NcTextCatalog } from '../../text-catalog.js'
import type { ClosedWindow } from '../../timelapse/window-bounds.js'
import { stateSummarySubjects } from '../state-summary-delivery.js'
import { stateSources, type NcStateSourcePorts } from '../state-sources.js'
import { collectStateSummary, stateSummaryText } from '../state-summary.js'

const NOW = Date.UTC(2026, 11, 15, 8, 0)
const WINDOW: ClosedWindow = { startMs: NOW - 60_000, endMs: NOW }
const FACTS: NcSystemEventFacts = {
  eventId: 'x',
  timestamp: NOW,
  category: 'test',
  data: {},
}
const DEVICES: Readonly<Record<number, NcDeviceIdentity>> = {
  4385: {
    deviceId: 4385,
    type: 'vacuum',
    name: 'Robot piano terra',
    isCamera: false,
  },
  5357: {
    deviceId: 5357,
    type: DeviceType.Sensor,
    name: 'Fontanella',
    isCamera: false,
  },
}
const lookup = (id: number): NcDeviceIdentity | undefined => DEVICES[id]

const CLEAN = 'vocab:consumable.dreame.cleanWater'
const DIRTY = 'vocab:consumable.dreame.dirtyWater'

function supply(deviceId: number, key: string, labelKey: string, since: number): NcOpenAlert {
  const subject = incomingFromProviderConsumableBand({
    facts: FACTS,
    deviceId,
    band: 'low',
    item: { key, label: 'Provider English', labelKey, form: 'tank' },
    attention: 'low',
    identity: lookup(deviceId),
  }).subject.systemEvent
  if (subject === undefined) throw new Error('no subject')
  return { family: 'consumable', since, subject, measured: true }
}

function battery(deviceId: number): NcOpenAlert {
  const subject = incomingFromBatteryBand({
    facts: FACTS,
    deviceId,
    band: 'low',
    reading: { percentage: 5, lastUpdated: NOW },
    identity: lookup(deviceId),
  }).subject.systemEvent
  if (subject === undefined) throw new Error('no subject')
  return { family: 'battery', since: NOW - 1_000, subject, measured: true }
}

function ports(alerts: readonly NcOpenAlert[]): NcStateSourcePorts {
  return {
    alerts: () => alerts,
    liveness: () => [],
    state: () => [],
    lookup,
    devicesAnswered: () => true,
    nodes: { complete: true, online: () => true },
    livenessHoldoffMs: 5 * 60_000,
  }
}

const INPUT: NcRuleInput = NcRuleInputSchema.parse({
  name: 'Ciotole',
  delivery: 'system-event',
  conditions: {
    systemEvent: { kinds: ['device-consumable-low', 'device-battery-low'] },
  },
  targets: [{ targetId: 't' }],
})
const RULE: NcRule = {
  ...INPUT,
  id: 'rule-1',
  createdBy: 'admin',
  createdAt: 0,
  updatedAt: 0,
  enabled: true,
  disabledTargetIds: [],
}

function build(alerts: readonly NcOpenAlert[], split: 'rule' | 'section') {
  const summary = collectStateSummary({
    rule: RULE,
    sources: stateSources(ports(alerts)),
    nowMs: NOW,
    isMuted: () => false,
  })
  const text = stateSummaryText({
    texts: new NcTextCatalog({ language: 'it' }),
    summary,
    nowMs: NOW,
    timeZone: 'UTC',
  })
  return stateSummarySubjects({
    rule: RULE,
    summary,
    text,
    window: WINDOW,
    split,
  })
}

describe('{{item}} of a scheduled summary (planning#1256)', () => {
  it('is the localized names of every covered item, comma-joined, de-duplicated, in listed order', () => {
    const rows = build(
      [
        supply(4385, 'dirtyWater', DIRTY, NOW - 3_000),
        supply(4385, 'cleanWater', CLEAN, NOW - 4_000),
        // The same item on another device: named once.
        supply(5357, 'cleanWater', CLEAN, NOW - 2_000),
      ],
      'rule',
    )
    // Listed per device (Fontanella, then Robot), oldest first inside one.
    expect(rows[0]?.systemEvent?.textParams?.['item']).toBe(
      'Serbatoio acqua pulita, Serbatoio acqua sporca',
    )
  })

  it('on a per-section row is that section’s items only; a section with none leaves it empty', () => {
    const rows = build([supply(4385, 'cleanWater', CLEAN, NOW - 4_000), battery(5357)], 'section')
    const byKind = Object.fromEntries(
      rows.map((row) => [row.systemEvent?.kind, row.systemEvent?.textParams?.['item']]),
    )
    expect(byKind['device-consumable-low']).toBe('Serbatoio acqua pulita')
    expect(byKind['device-battery-low']).toBe('')
  })
  it('reaches a rule template as {{item}} when the row is rendered', () => {
    const [row] = build(
      [
        supply(4385, 'cleanWater', CLEAN, NOW - 4_000),
        supply(5357, 'dirtyWater', DIRTY, NOW - 2_000),
      ],
      'rule',
    )
    if (row?.systemEvent === undefined) throw new Error('no row')
    const entry: NcOutboxEntry = {
      id: 'rule-1:x:t',
      ruleId: 'rule-1',
      targetId: 't',
      deviceId: 0,
      recordKind: 'system-event',
      recordId: row.recordId,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: NOW,
      updatedAt: NOW,
      payload: {
        ruleName: 'Ciotole',
        delivery: 'immediate',
        priority: 3,
        media: 'none',
        subject: {
          deviceId: 0,
          className: 'event',
          zones: [],
          timestamp: NOW,
          systemEvent: row.systemEvent,
        },
      },
    }
    const vars = buildTemplateVars(new NcTextCatalog({ language: 'it' }), entry, 'x', [], 'UTC')
    expect(vars['item']).toBe('Serbatoio acqua sporca, Serbatoio acqua pulita')
  })

  it('names an episode frozen before the keyed params existed in the notification language', () => {
    // A row opened by an older build carries only the provider's English noun:
    // no itemKey, no label reference. Its subject still names the item.
    const fresh = supply(4385, 'cleanWater', CLEAN, NOW - 4_000)
    const old: NcOpenAlert = {
      ...fresh,
      subject: {
        ...fresh.subject,
        textParams: {
          deviceName: 'Robot piano terra',
          item: 'Clean water tank',
          form: 'tank',
          attention: 'low',
        },
      },
    }
    const [row] = build([old], 'rule')
    expect(row?.systemEvent?.textParams?.['item']).toBe('acqua pulita')
    expect(row?.systemEvent?.textParams?.['summaryText']).not.toContain('Clean water tank')
  })
})
