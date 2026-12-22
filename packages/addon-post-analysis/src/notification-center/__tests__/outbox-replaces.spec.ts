/**
 * planning#1481, the outbox half: a covered row is held for the winner's wait, and dropped only
 * when the winner REALLY reached the same recipient (`deliveredAt`, stamped by the one real send).
 *
 * Disarm: make `coverVerdict` answer `send` -> every "covered" case fails; judge on `status`
 * instead of `deliveredAt` -> the skipped-winner cases fail; drop `holdMs` from `pendingFrom` ->
 * the hold cases fail.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcCoverWinner } from '../replace-cover.js'
import {
  type NcDeliverResult,
  NcOutbox,
  type NcOutboxEnqueueInput,
  type NcOutboxEntry,
} from '../outbox.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const T0 = 1_000_000
const WINNER: NcCoverWinner = {
  ruleId: 'door',
  ruleName: 'Doorbell',
  waitMs: 10_000,
  silenceMs: 60_000,
}

type Outcome = 'delivered' | 'skipped' | 'failed'

function row(
  ruleId: string,
  opts: {
    readonly target?: string
    readonly device?: number
    readonly record?: string
    readonly winners?: readonly NcCoverWinner[]
    readonly priority?: number
  } = {},
): NcOutboxEnqueueInput {
  const device = opts.device ?? 104
  return {
    ruleId,
    targetId: opts.target ?? 'phone',
    deviceId: device,
    recordKind: 'object-event',
    recordId: opts.record ?? `ev-${ruleId}`,
    payload: {
      ruleName: ruleId,
      delivery: 'immediate',
      priority: opts.priority ?? 3,
      media: 'best',
      ...(opts.winners !== undefined ? { replacers: opts.winners } : {}),
      subject: {
        deviceId: device,
        eventId: `ev-${ruleId}`,
        className: 'person',
        zones: [],
        timestamp: 1_000,
      },
    },
    ...(opts.winners !== undefined && opts.winners.length > 0
      ? { holdMs: Math.max(...opts.winners.map((w) => w.waitMs)) }
      : {}),
  }
}

function rig(
  outcomeOf: (entry: NcOutboxEntry) => Outcome = () => 'delivered',
  world = makeNcRecords(),
  clock = { now: T0 },
  sent: string[] = [],
) {
  const outbox = new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver: async (entry): Promise<NcDeliverResult> => {
      const outcome = outcomeOf(entry)
      if (outcome === 'failed') return { ok: false, error: 'relay 500', permanent: true }
      if (outcome === 'skipped') return { ok: true }
      sent.push(`${entry.ruleId}:${entry.targetId}`)
      return { ok: true, delivered: true }
    },
    now: () => clock.now,
    backoffBaseMs: 1_000,
    backoffCapMs: 1_000,
  })
  const tick = async (ms: number): Promise<void> => {
    clock.now += ms
    await outbox.drainOnce()
    await outbox.idle()
  }
  const status = async (ruleId: string, target = 'phone'): Promise<NcOutboxEntry | undefined> =>
    (await outbox.queryHistory({ ruleId, limit: 10 })).find((e) => e.targetId === target)
  return { outbox, clock, sent, tick, status, world }
}

describe('a covered row is held for the winner wait', () => {
  it('is not sent before the wait runs out', async () => {
    const r = rig()
    await r.outbox.enqueue([row('person', { winners: [WINNER] })])
    await r.tick(5_000)
    expect(r.sent).toEqual([])
    await r.tick(6_000)
    expect(r.sent).toEqual(['person:phone'])
  })

  it('is dropped when the winner fired in the wait and really reached the same recipient', async () => {
    const r = rig()
    await r.outbox.enqueue([row('person', { winners: [WINNER] })])
    await r.tick(3_000)
    await r.outbox.enqueue([row('door')])
    await r.tick(0)
    await r.tick(8_000)
    expect(r.sent).toEqual(['door:phone'])
    const covered = await r.status('person')
    expect(covered?.status).toBe('sent')
    expect(covered?.payload.replacedBy).toMatchObject({ ruleId: 'door', ruleName: 'Doorbell' })
  })

  it('is sent when nobody rings', async () => {
    const r = rig()
    await r.outbox.enqueue([row('person', { winners: [WINNER] })])
    await r.tick(11_000)
    expect(r.sent).toEqual(['person:phone'])
    expect((await r.status('person'))?.payload.replacedBy).toBeUndefined()
  })

  it('stays silent for the silence window after the winner fired', async () => {
    const r = rig()
    await r.outbox.enqueue([row('door')])
    await r.tick(1_000)
    await r.tick(30_000)
    await r.outbox.enqueue([row('person', { winners: [WINNER], record: 'ev-late' })])
    await r.tick(11_000)
    expect(r.sent).toEqual(['door:phone'])
  })

  it('sends a person who comes after the silence ran out', async () => {
    const r = rig()
    await r.outbox.enqueue([row('door')])
    await r.tick(1_000)
    await r.tick(70_000)
    await r.outbox.enqueue([row('person', { winners: [WINNER], record: 'ev-later' })])
    await r.tick(11_000)
    expect(r.sent).toEqual(['door:phone', 'person:phone'])
  })
})

describe('only what was really delivered to the same recipient and camera covers', () => {
  it('another camera covers nothing', async () => {
    const r = rig()
    await r.outbox.enqueue([row('person', { winners: [WINNER] })])
    await r.outbox.enqueue([row('door', { device: 105 })])
    await r.tick(11_000)
    expect(r.sent).toEqual(['door:phone', 'person:phone'])
  })

  it('another recipient covers nothing', async () => {
    const r = rig()
    await r.outbox.enqueue([row('person', { winners: [WINNER] })])
    await r.outbox.enqueue([row('door', { target: 'tablet' })])
    await r.tick(11_000)
    expect(r.sent.sort()).toEqual(['door:tablet', 'person:phone'])
  })

  it('a winner that was skipped (snoozed, disabled, suppressed) covers nothing', async () => {
    const r = rig((e) => (e.ruleId === 'door' ? 'skipped' : 'delivered'))
    await r.outbox.enqueue([row('person', { winners: [WINNER] })])
    await r.outbox.enqueue([row('door')])
    await r.tick(11_000)
    await r.tick(4_000)
    expect(r.sent).toEqual(['person:phone'])
    expect((await r.status('door'))?.status).toBe('sent')
  })

  it('a winner that failed covers nothing', async () => {
    const r = rig((e) => (e.ruleId === 'door' ? 'failed' : 'delivered'))
    await r.outbox.enqueue([row('person', { winners: [WINNER] })])
    await r.outbox.enqueue([row('door')])
    await r.tick(11_000)
    await r.tick(4_000)
    expect(r.sent).toEqual(['person:phone'])
  })

  it('waits for a winner that fired in time but has not settled, then judges it', async () => {
    const r = rig()
    await r.outbox.enqueue([row('person', { winners: [WINNER] })])
    // The winner itself is held for 12 s: still unsettled when the covered hold ends.
    await r.outbox.enqueue([{ ...row('door'), holdMs: 12_000 }])
    await r.tick(11_000)
    expect(r.sent).toEqual([])
    await r.tick(2_000)
    await r.tick(3_100)
    expect(r.sent).toEqual(['door:phone'])
    expect((await r.status('person'))?.payload.replacedBy?.ruleId).toBe('door')
  })

  it('two winners for one rule: either one covers', async () => {
    const other: NcCoverWinner = { ...WINNER, ruleId: 'bell2', ruleName: 'Bell 2' }
    const r = rig()
    await r.outbox.enqueue([row('person', { winners: [WINNER, other] })])
    await r.outbox.enqueue([row('bell2')])
    await r.tick(11_000)
    await r.tick(4_000)
    expect(r.sent).toEqual(['bell2:phone'])
    expect((await r.status('person'))?.payload.replacedBy?.ruleId).toBe('bell2')
  })
})

describe('a row with no link keeps today timing', () => {
  it('is sent at once', async () => {
    const r = rig()
    await r.outbox.enqueue([row('person')])
    await r.tick(0)
    expect(r.sent).toEqual(['person:phone'])
  })
})

describe('a restart during the wait', () => {
  it('keeps the held row and still judges it', async () => {
    const first = rig()
    await first.outbox.enqueue([row('person', { winners: [WINNER] })])
    await first.tick(3_000)
    await first.outbox.enqueue([row('door')])
    await first.tick(0)
    const second = rig(undefined, first.world, first.clock, first.sent)
    await second.outbox.load()
    await second.tick(8_000)
    expect(first.sent).toEqual(['door:phone'])
    expect((await second.status('person'))?.payload.replacedBy?.ruleId).toBe('door')
  })

  it('sends the held row after the restart when nobody rang', async () => {
    const first = rig()
    await first.outbox.enqueue([row('person', { winners: [WINNER] })])
    await first.tick(3_000)
    const second = rig(undefined, first.world, first.clock, first.sent)
    await second.outbox.load()
    await second.tick(8_000)
    expect(first.sent).toEqual(['person:phone'])
  })
})
