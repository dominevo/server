/**
 * planning#1505 — a state summary whose rows the outbox refused is NOT stamped as sent: the
 * next tick builds it again (rows already stored are dedup hits) and the stamp lands only
 * when every row is kept, or after the tenth refusal with an error on record.
 */
import { DeviceType, NcRuleSchema, scheduleForSendTimes } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import { failedResult, queuedResult } from '../../__tests__/enqueue-fixtures.js'
import { makeNcRecords } from '../../__tests__/support/nc-test-deps.js'
import type { NcEnqueueResult } from '../../enqueue-result.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { NcStateSummaryService } from '../state-summary-service.js'

const MIN = 60_000
const AT_0800 = Date.UTC(2026, 8, 25, 8, 0)

const RULE = NcRuleSchema.parse({
  id: 'r1',
  name: 'Stato',
  delivery: 'system-event',
  conditions: { systemEvent: { kinds: ['device-offline'] } },
  systemEventDelivery: {
    mode: 'summary',
    schedule: scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 8 * 60 }], 'UTC'),
  },
  targets: [{ targetId: 't' }],
  createdBy: 'admin',
  createdAt: 0,
  updatedAt: 0,
})

async function harness(answer: () => NcEnqueueResult) {
  const live = { rules: [RULE] }
  const clock = { now: AT_0800 - 3 * 60 * MIN }
  const error = vi.fn()
  const logger = { ...makeSilentLogger(), error }
  const enqueue = vi.fn(async () => ({
    ...answer(),
    targetIds: ['t'],
  }))
  const service = new NcStateSummaryService({
    records: makeNcRecords().records,
    logger,
    now: () => clock.now,
    rules: () => live.rules,
    alerts: () => [],
    liveness: () => [
      {
        subject: 'device:20',
        state: 'offline',
        kind: 'device-offline',
        deviceId: 20,
        updatedAt: AT_0800 - 3_600_000,
      },
    ],
    lookup: (id) => ({ deviceId: id, type: DeviceType.Camera, name: 'Front door', isCamera: true }),
    devicesAnswered: () => true,
    livenessHoldoffMs: 0,
    isMuted: () => false,
    texts: () => new NcTextCatalog(),
    enqueue,
  })
  await service.load()
  await service.tick() // arms the rule at 05:00
  clock.now = AT_0800 + MIN
  return { service, enqueue, error, clock, live }
}

describe('a state summary the outbox refused (planning#1505)', () => {
  it('is retried on the next tick and sent once it lands, never stamped on the refusal', async () => {
    let refuse = true
    const h = await harness(() => (refuse ? failedResult() : queuedResult(1)))
    expect((await h.service.tick()).failed).toBe(1)
    refuse = false
    expect((await h.service.tick()).sent).toBe(1)
    expect(h.enqueue).toHaveBeenCalledTimes(2)
    await h.service.tick()
    expect(h.enqueue).toHaveBeenCalledTimes(2)
    expect(h.error).not.toHaveBeenCalled()
  })

  it('settles the window with an error log after ten refusals', async () => {
    const h = await harness(() => failedResult())
    for (let i = 0; i < 9; i += 1) expect((await h.service.tick()).failed).toBe(1)
    expect((await h.service.tick()).sent).toBe(1)
    expect(h.error).toHaveBeenCalledTimes(1)
    await h.service.tick()
    expect(h.enqueue).toHaveBeenCalledTimes(10)
  })

  it("an EDITED rule starts its tries again: the old rule's refusals are not counted against it", async () => {
    const h = await harness(() => failedResult())
    for (let i = 0; i < 9; i += 1) expect((await h.service.tick()).failed).toBe(1)
    h.live.rules = [NcRuleSchema.parse({ ...RULE, name: 'Stato 2', updatedAt: 1 })]
    expect((await h.service.tick()).failed).toBe(1)
    expect(h.error).not.toHaveBeenCalled()
  })

  it('a rule that LEFT the live set (removed, disabled) starts its tries again when it returns', async () => {
    const h = await harness(() => failedResult())
    for (let i = 0; i < 9; i += 1) expect((await h.service.tick()).failed).toBe(1)
    h.live.rules = []
    await h.service.tick()
    h.live.rules = [RULE]
    expect((await h.service.tick()).failed).toBe(1)
    expect(h.error).not.toHaveBeenCalled()
  })
})
