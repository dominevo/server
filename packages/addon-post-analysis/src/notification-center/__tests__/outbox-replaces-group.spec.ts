/**
 * planning#1481, the group half: a covered rule in a group window. The window ending never
 * shortens the replace hold, and a summary is replaced only when the leader AND every folded
 * member are covered; members of a replaced group record who replaced them.
 *
 * Disarm: drop the `Math.max` in `releaseGroupHold` -> the hold case fails; judge only the
 * first fire time -> the "one member outside the window" case fails.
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
import { outboxEntryId } from '../outbox-key.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const T0 = 1_000_000
const WINNER: NcCoverWinner = {
  ruleId: 'door',
  ruleName: 'Doorbell',
  waitMs: 10_000,
  silenceMs: 60_000,
}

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

function rig() {
  const world = makeNcRecords()
  const clock = { now: T0 }
  const sent: string[] = []
  const outbox = new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver: async (entry): Promise<NcDeliverResult> => {
      sent.push(`${entry.ruleId}:${entry.recordId}`)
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

/** A member held by a group window: carries the winners it would be covered by. */
function member(record: string): NcOutboxEnqueueInput {
  const base = row('person', { winners: [WINNER], record })
  return {
    ...base,
    holdMs: 0,
    payload: { ...base.payload, groupHold: { key: 'k', openedAt: T0, releaseAt: T0 + 60_000 } },
  }
}

describe('a covered row in a group window', () => {
  it('a single release does not shorten the replace hold', async () => {
    const r = rig()
    await r.outbox.enqueue([member('m1')])
    await r.tick(1_000)
    await r.outbox.releaseGroupHold(outboxEntryId(member('m1')))
    await r.tick(1_000)
    expect(r.sent).toEqual([])
    await r.tick(10_000)
    expect(r.sent).toEqual(['person:m1'])
  })

  it('a single release is still covered by a winner that rings inside the hold', async () => {
    const r = rig()
    await r.outbox.enqueue([member('m1')])
    await r.outbox.releaseGroupHold(outboxEntryId(member('m1')))
    await r.tick(2_000)
    await r.outbox.enqueue([row('door')])
    await r.tick(0)
    await r.tick(9_000)
    expect(r.sent).toEqual(['door:ev-door'])
    expect((await r.status('person'))?.payload.replacedBy).toMatchObject({ ruleId: 'door' })
  })

  it('a summary is replaced when the leader and every member are covered, and members say by whom', async () => {
    const r = rig()
    await r.outbox.enqueue([member('m1')])
    await r.tick(2_000)
    await r.outbox.enqueue([member('m2')])
    await r.outbox.enqueue([row('door')])
    await r.tick(0)
    const ids = [outboxEntryId(member('m1')), outboxEntryId(member('m2'))]
    await r.outbox.commitGrouped([row('person', { record: 'sum' })], ids)
    await r.tick(15_000)
    expect(r.sent).toEqual(['door:ev-door'])
    const all = await r.outbox.queryHistory({ ruleId: 'person', limit: 10 })
    expect(all).toHaveLength(3)
    for (const e of all) {
      expect(e.status).toBe('sent')
      expect(e.payload.replacedBy).toMatchObject({ ruleId: 'door' })
    }
  })

  it('a summary is sent when one member falls outside the winner window', async () => {
    const r = rig()
    await r.outbox.enqueue([member('m1')])
    await r.tick(20_000)
    await r.outbox.enqueue([member('m2')])
    await r.outbox.enqueue([row('door')])
    await r.tick(0)
    const ids = [outboxEntryId(member('m1')), outboxEntryId(member('m2'))]
    await r.outbox.commitGrouped([row('person', { record: 'sum' })], ids)
    await r.tick(15_000)
    expect(r.sent).toContain('person:sum')
    const members = (await r.outbox.queryHistory({ ruleId: 'person', limit: 10 })).filter(
      (e) => e.recordId !== 'sum',
    )
    for (const e of members) expect(e.payload.replacedBy).toBeUndefined()
  })
})
