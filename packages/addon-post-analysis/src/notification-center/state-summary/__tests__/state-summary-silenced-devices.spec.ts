/**
 * A scheduled state summary speaks of several devices (D1352): a person who silenced one gets it
 * without that device and is told one was left out; everybody else gets it whole. A summary a
 * single reason emptied is queued whole for the send gate to end; one emptied by a stop and a
 * silence together is not queued at all.
 * Disarm: ignore `deviceSilences` in `leftOutBy` -> every recipient gets the whole summary.
 */
import { DeviceType, NcRuleSchema, scheduleForSendTimes } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import { queuedResult } from '../../__tests__/enqueue-fixtures.js'
import { makeNcRecords } from '../../__tests__/support/nc-test-deps.js'
import type { NcRuleSubject } from '../../rule-engine.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { NcStateSummaryService } from '../state-summary-service.js'

const AT_0800 = Date.UTC(2026, 8, 25, 8, 0)
const TARGETS = ['whole', 'partial', 'silent', 'mixed'] as const

const RULE = NcRuleSchema.parse({
  id: 'r1',
  name: 'State',
  delivery: 'system-event',
  conditions: { systemEvent: { kinds: ['device-offline'] } },
  systemEventDelivery: {
    mode: 'summary',
    schedule: scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 8 * 60 }], 'UTC'),
  },
  targets: TARGETS.map((targetId) => ({ targetId })),
  createdBy: 'admin',
  createdAt: 0,
  updatedAt: 0,
})
const SILENCED: Readonly<Record<string, readonly number[]>> = {
  partial: [20],
  silent: [20, 21],
  mixed: [21],
}
const STOPPED: Readonly<Record<string, readonly number[]>> = { mixed: [20] }

interface Sent {
  readonly only: readonly string[] | undefined
  readonly subject: NcRuleSubject
}

async function sentBy(anyWindow = true): Promise<readonly Sent[]> {
  const clock = { now: AT_0800 - 3 * 3_600_000 }
  const sent: Sent[] = []
  const recipients = async (): Promise<readonly string[]> => [...TARGETS]
  const among = (
    table: Readonly<Record<string, readonly number[]>>,
    targetId: string,
    deviceIds: readonly number[],
  ): ReadonlySet<number> => new Set(deviceIds.filter((id) => table[targetId]?.includes(id)))
  const service = new NcStateSummaryService({
    records: makeNcRecords().records,
    logger: makeSilentLogger(),
    now: () => clock.now,
    rules: () => [RULE],
    alerts: () => [],
    liveness: () =>
      [20, 21].map((deviceId) => ({
        subject: `device:${deviceId}`,
        state: 'offline',
        kind: 'device-offline',
        deviceId,
        updatedAt: AT_0800 - 3_600_000,
      })),
    lookup: (deviceId) => ({
      deviceId,
      type: DeviceType.Camera,
      name: `Camera ${deviceId}`,
      isCamera: true,
    }),
    devicesAnswered: () => true,
    livenessHoldoffMs: 0,
    isMuted: () => false,
    texts: () => new NcTextCatalog(),
    enqueue: async (_rule, subject, _origin, only) => {
      sent.push({ only: only === undefined ? undefined : [...only], subject })
      return { ...queuedResult(1), targetIds: ['t'] }
    },
    deviceStops: {
      isStoppedByAnyone: (id) => id === 20,
      stoppedDevicesOf: async ({ targetId, deviceIds }) => among(STOPPED, targetId, deviceIds),
      recipients,
    },
    deviceSilences: {
      anyWindow: () => anyWindow,
      silencedDevicesOf: async ({ targetId, deviceIds }) => among(SILENCED, targetId, deviceIds),
      recipients,
    },
  })
  await service.load()
  await service.tick()
  clock.now = AT_0800 + 60_000
  expect((await service.tick()).sent).toBe(1)
  return sent
}

const paramOf = ({ subject }: Sent, name: string): string | undefined =>
  subject.systemEvent?.textParams?.[name]

describe('a state summary for a person who silenced a device', () => {
  it('leaves that device out for them only, and says one was left out', async () => {
    const sent = await sentBy()
    expect(
      sent.map((s) => [
        s.only,
        paramOf(s, 'summaryCount'),
        s.subject.systemEvent?.coveredDeviceIds,
      ]),
    ).toEqual([
      [['whole'], '2', [20, 21]],
      [['partial'], '1', [21]],
      // Everything silenced: queued whole, and the send gate ends the row with its reason.
      [['silent'], '2', [20, 21]],
      // `mixed` stopped one and silenced the other: no gate would end that row, so none is queued.
    ])
    const [whole, partial] = sent
    expect(paramOf(partial ?? sent[0]!, 'summaryText')).toContain('1 more is not listed')
    expect(paramOf(partial ?? sent[0]!, 'summaryText')).not.toContain('Camera 20')
    expect(paramOf(whole ?? sent[0]!, 'summaryText')).not.toContain('not listed')
    expect(paramOf(whole ?? sent[0]!, 'summaryText')).toContain('Camera 20')
  })

  it('is one message for everybody when no window is open', async () => {
    const sent = await sentBy(false)
    const forPartial = sent.find((s) => s.only?.includes('partial') === true)
    expect(forPartial === undefined ? undefined : paramOf(forPartial, 'summaryCount')).toBe('2')
  })
})
