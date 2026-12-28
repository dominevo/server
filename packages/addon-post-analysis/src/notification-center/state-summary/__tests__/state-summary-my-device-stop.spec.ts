/**
 * A state summary speaks of several cameras (planning#1504): a person who stopped one gets it
 * without that camera, everybody else gets it whole.
 */
import { DeviceType, NcRuleSchema, scheduleForSendTimes } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import { queuedResult } from '../../__tests__/enqueue-fixtures.js'
import { makeNcRecords } from '../../__tests__/support/nc-test-deps.js'
import type { NcRuleSubject } from '../../rule-engine.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { NcStateSummaryService, type NcSummaryDeviceStops } from '../state-summary-service.js'

const AT_0800 = Date.UTC(2026, 8, 25, 8, 0)

const RULE = NcRuleSchema.parse({
  id: 'r1',
  name: 'State',
  delivery: 'system-event',
  conditions: { systemEvent: { kinds: ['device-offline'] } },
  systemEventDelivery: {
    mode: 'summary',
    schedule: scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 8 * 60 }], 'UTC'),
  },
  targets: [{ targetId: 'whole' }, { targetId: 'partial' }, { targetId: 'silent' }],
  createdBy: 'admin',
  createdAt: 0,
  updatedAt: 0,
})
const STOPS: Readonly<Record<string, readonly number[]>> = { partial: [20], silent: [20, 21] }

interface Sent {
  readonly only: readonly string[] | undefined
  readonly subject: NcRuleSubject
}

async function sentBy(over: Partial<NcSummaryDeviceStops> = {}): Promise<readonly Sent[]> {
  const clock = { now: AT_0800 - 3 * 3_600_000 }
  const sent: Sent[] = []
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
      isStoppedByAnyone: (id) => id === 20 || id === 21,
      stoppedDevicesOf: async ({ targetId, deviceIds }) =>
        new Set(deviceIds.filter((id) => STOPS[targetId]?.includes(id) === true)),
      recipients: async (rule) => rule.targets.map(({ targetId }) => targetId),
      ...over,
    },
  })
  await service.load()
  await service.tick()
  clock.now = AT_0800 + 60_000
  expect((await service.tick()).sent).toBe(1)
  return sent
}

const countOf = ({ subject }: Sent): string | undefined =>
  subject.systemEvent?.textParams?.['summaryCount']

describe('a state summary for a person who stopped a camera', () => {
  it('drops that camera for them only; one who stopped them all gets a row the gate ends', async () => {
    const sent = await sentBy()
    expect(sent.map((s) => [s.only, countOf(s), s.subject.systemEvent?.coveredDeviceIds])).toEqual([
      [['whole'], '2', [20, 21]],
      [['partial'], '1', [21]],
      [['silent'], '2', [20, 21]],
    ])
  })

  it('is one message for everybody when nobody stopped anything', async () => {
    const sent = await sentBy({ isStoppedByAnyone: () => false })
    expect(sent.map((s) => s.only)).toEqual([undefined])
  })

  it('is sent whole when the recipients cannot be read', async () => {
    const sent = await sentBy({
      recipients: async () => {
        throw new Error('directory down')
      },
    })
    expect(sent.map((s) => [s.only, countOf(s)])).toEqual([[undefined, '2']])
  })
})
