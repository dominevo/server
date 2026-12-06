/**
 * planning#986 — the drain is fair across (target, rule) lanes, parallel across targets,
 * reports a backlogged lane once, and a folded member follows its summary's outcome.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { type NcDeliverResult, NcOutbox, type NcOutboxEnqueueInput } from '../outbox.js'
import { makeNcRecords } from './support/nc-test-deps.js'

function input(ruleId: string, targetId: string, n: number): NcOutboxEnqueueInput {
  return {
    ruleId,
    targetId,
    deviceId: 7,
    recordKind: 'object-event',
    recordId: `ev-${ruleId}-${targetId}-${n}`,
    trackId: `trk-${ruleId}-${targetId}-${n}`,
    payload: {
      ruleName: ruleId,
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      subject: {
        deviceId: 7,
        trackId: `trk-${n}`,
        eventId: `ev-${n}`,
        className: 'person',
        zones: [],
        timestamp: 1_000 + n,
      },
    },
  }
}

interface Warn {
  readonly message: string
  readonly meta: unknown
}

function make(deliver: (id: string, target: string) => Promise<NcDeliverResult>) {
  const world = makeNcRecords()
  let now = 1_000_000
  const warns: Warn[] = []
  const base = makeSilentLogger()
  const logger = {
    ...base,
    warn: (message: string, ctx?: { meta?: unknown }) => {
      warns.push({ message, meta: ctx?.meta })
    },
  }
  const outbox = new NcOutbox({
    records: world.records,
    logger,
    deliver: (entry) => deliver(entry.recordId, entry.targetId),
    now: () => now,
  })
  return {
    outbox,
    warns,
    world,
    advance: (ms: number) => {
      now += ms
    },
  }
}

describe('drain fairness (planning#986)', () => {
  it('attempts a fault row in a quiet lane on the first tick despite a 500-row flood', async () => {
    const attempted: string[] = []
    const h = make(async (id) => {
      attempted.push(id)
      return { ok: true }
    })
    const flood = Array.from({ length: 500 }, (_, i) => input('bulk', 'scraper', i))
    await h.outbox.enqueue(flood)
    h.advance(1)
    await h.outbox.enqueue([input('fault', 'ops', 0)])
    await h.outbox.drainOnce()
    expect(attempted).toContain('ev-fault-ops-0')
    expect(attempted.length).toBe(20)
  })

  it('keeps the rows of one target in order', async () => {
    const order: string[] = []
    const h = make(async (id) => {
      order.push(id)
      return { ok: true }
    })
    for (let i = 0; i < 5; i += 1) {
      await h.outbox.enqueue([input('bulk', 'scraper', i)])
      h.advance(1)
    }
    await h.outbox.drainOnce()
    expect(order).toEqual([0, 1, 2, 3, 4].map((i) => `ev-bulk-scraper-${i}`))
  })

  it('runs different targets concurrently', async () => {
    const gates = new Map<string, () => void>()
    const started: string[] = []
    const h = make(
      (id, target) =>
        new Promise<NcDeliverResult>((resolve) => {
          started.push(target)
          gates.set(target, () => resolve({ ok: true }))
          void id
        }),
    )
    await h.outbox.enqueue([input('a', 'one', 0), input('b', 'two', 0)])
    const drain = h.outbox.drainOnce()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect([...started].sort()).toEqual(['one', 'two'])
    for (const open of gates.values()) open()
    await drain
  })

  it('warns once per lane when its oldest due row is old, and reports the backlog', async () => {
    const h = make(async () => ({ ok: false, error: 'down', permanent: false }))
    await h.outbox.enqueue([input('bulk', 'scraper', 0)])
    h.advance(11 * 60_000)
    await h.outbox.drainOnce()
    await h.outbox.drainOnce()
    expect(h.warns.filter((w) => w.message.includes('backlogged'))).toHaveLength(1)
    const lanes = h.outbox.backlog()
    expect(lanes).toHaveLength(1)
    expect(lanes[0]?.pending).toBe(1)
  })
})

describe('folded members follow the summary (planning#986)', () => {
  async function folded(result: NcDeliverResult) {
    const h = make(async () => result)
    await h.outbox.enqueue([input('grp', 'phone', 1), input('grp', 'phone', 2)])
    const heldIds = h.outbox.pendingEntries().map((e) => e.id)
    const summary = input('grp', 'phone', 99)
    const summaryId = await h.outbox.commitGrouped([summary], heldIds)
    return { h, heldIds, summaryId }
  }

  it('members are not sent before the summary is delivered, and become sent after', async () => {
    const { h, heldIds, summaryId } = await folded({ ok: true })
    for (const id of heldIds) {
      expect(h.outbox.getPending(id)?.status).toBe('pending')
      expect(h.outbox.getPending(id)?.payload.groupedInto).toBe(summaryId)
    }
    await h.outbox.drainOnce()
    for (const id of heldIds) expect(h.outbox.getPending(id)).toBeUndefined()
    const history = await h.outbox.queryHistory({ limit: 100 })
    const members = history.filter((e) => heldIds.includes(e.id))
    expect(members.map((e) => e.status)).toEqual(['sent', 'sent'])
    expect(members.every((e) => e.payload.groupedInto === summaryId)).toBe(true)
  })

  it('members die with a dead summary', async () => {
    const { h, heldIds } = await folded({ ok: false, error: 'gone', permanent: true })
    await h.outbox.drainOnce()
    const history = await h.outbox.queryHistory({ limit: 100 })
    const members = history.filter((e) => heldIds.includes(e.id))
    expect(members.map((e) => e.status)).toEqual(['dead', 'dead'])
  })
})
