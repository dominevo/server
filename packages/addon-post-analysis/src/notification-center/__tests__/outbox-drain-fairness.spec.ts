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

/** The same records, whose `get` throws while `failing()` is true. */
function failingReads<R extends object>(records: R, failing: () => boolean): R {
  const wrapHandle = <H extends object>(handle: H): H =>
    new Proxy(handle, {
      get(target, prop) {
        const value = Reflect.get(target, prop)
        if (prop === 'get' && failing()) {
          return async () => {
            throw new Error('store down')
          }
        }
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  return new Proxy(records, {
    get(target, prop) {
      const value = Reflect.get(target, prop)
      if (prop === 'kind' && typeof value === 'function') {
        return (...args: unknown[]) => wrapHandle(value.apply(target, args))
      }
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

interface Warn {
  readonly message: string
  readonly meta: unknown
}

function make(
  deliver: (id: string, target: string) => Promise<NcDeliverResult>,
  opts: {
    failReads?: () => boolean
    limit?: (targetId: string) => number | null
    immediate?: boolean
  } = {},
) {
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
    records:
      opts.failReads === undefined ? world.records : failingReads(world.records, opts.failReads),
    logger,
    deliver: (entry) => deliver(entry.recordId, entry.targetId),
    now: () => now,
    ...(opts.limit !== undefined ? { targetConcurrencyLimit: opts.limit } : {}),
    ...(opts.immediate === true ? { dispatchOnEnqueue: true } : {}),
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

/** A delivery that stays in flight until `releaseAll()`. */
function gated() {
  const gates: Array<() => void> = []
  const started: string[] = []
  let running = 0
  let peak = 0
  const deliver = (id: string, _target: string): Promise<NcDeliverResult> =>
    new Promise<NcDeliverResult>((resolve) => {
      started.push(id)
      running += 1
      peak = Math.max(peak, running)
      gates.push(() => {
        running -= 1
        resolve({ ok: true })
      })
    })
  return {
    deliver,
    started,
    peak: () => peak,
    releaseAll: () => {
      for (const open of gates.splice(0)) open()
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
    // one tick takes every due row, flood included
    expect(attempted.length).toBe(501)
  })

  it('with no limit every due row of one target starts in the same tick', async () => {
    const g = gated()
    const h = make(g.deliver)
    await h.outbox.enqueue(Array.from({ length: 30 }, (_, i) => input('bulk', 'scraper', i)))
    const drain = h.outbox.drainOnce()
    await Promise.resolve()
    await Promise.resolve()
    expect(g.started).toHaveLength(30)
    expect(g.peak()).toBe(30)
    g.releaseAll()
    await drain
  })

  it('with a limit of 2 at most 2 rows of that target are in flight, the rest wait unfailed', async () => {
    const g = gated()
    const h = make(g.deliver, { limit: () => 2 })
    await h.outbox.enqueue(Array.from({ length: 6 }, (_, i) => input('bulk', 'scraper', i)))
    const first = h.outbox.drainOnce()
    await Promise.resolve()
    await Promise.resolve()
    // a second tick while two are still in flight starts nothing for this target
    await h.outbox.drainOnce()
    expect(g.started).toHaveLength(2)
    expect(g.peak()).toBe(2)
    g.releaseAll()
    await first
    expect(h.outbox.pendingCount()).toBe(4)
    expect(h.outbox.pendingEntries().every((e) => e.attempts === 0)).toBe(true)
    const second = h.outbox.drainOnce()
    await Promise.resolve()
    await Promise.resolve()
    expect(g.started).toHaveLength(4)
    g.releaseAll()
    await second
  })

  it('a fault row is not delayed by a flood on another target', async () => {
    const g = gated()
    const h = make(g.deliver, { limit: (t) => (t === 'scraper' ? 1 : null) })
    await h.outbox.enqueue(Array.from({ length: 50 }, (_, i) => input('bulk', 'scraper', i)))
    h.advance(1)
    await h.outbox.enqueue([input('fault', 'ops', 0)])
    const drain = h.outbox.drainOnce()
    await Promise.resolve()
    await Promise.resolve()
    expect(g.started).toContain('ev-fault-ops-0')
    expect(g.started).toHaveLength(2)
    g.releaseAll()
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

describe('no queue for a target without a limit (planning#986)', () => {
  it('a row is attempted when it is enqueued, with no drain tick', async () => {
    const attempted: string[] = []
    const h = make(
      async (id) => {
        attempted.push(id)
        return { ok: true }
      },
      { immediate: true },
    )
    await h.outbox.enqueue([input('bulk', 'scraper', 0)])
    await h.outbox.idle()
    expect(attempted).toEqual(['ev-bulk-scraper-0'])
    expect(h.outbox.pendingCount()).toBe(0)
    const [row] = await h.outbox.queryHistory({ limit: 10 })
    expect(row?.status).toBe('sent')
  })

  it('a target with a limit is not dispatched at enqueue: it waits for the tick', async () => {
    const attempted: string[] = []
    const h = make(
      async (id) => {
        attempted.push(id)
        return { ok: true }
      },
      { immediate: true, limit: () => 1 },
    )
    await h.outbox.enqueue([input('bulk', 'scraper', 0)])
    await h.outbox.idle()
    expect(attempted).toEqual([])
    await h.outbox.drainOnce()
    expect(attempted).toHaveLength(1)
  })

  it('the row is durable before it is dispatched', async () => {
    let storedAtSend: string | null = null
    const world = makeNcRecords()
    const outbox = new NcOutbox({
      records: world.records,
      logger: makeSilentLogger(),
      deliver: async (entry) => {
        const rows = await new NcOutbox({
          records: world.records,
          logger: makeSilentLogger(),
          deliver: async () => ({ ok: true }),
        }).queryHistory({ limit: 10 })
        storedAtSend = rows.find((r) => r.id === entry.id)?.status ?? null
        return { ok: true }
      },
      now: () => 1_000_000,
      dispatchOnEnqueue: true,
    })
    await outbox.enqueue([input('bulk', 'scraper', 0)])
    await outbox.idle()
    expect(storedAtSend).toBe('pending')
  })
})

describe('fair pick inside one target and the lane cap (planning#986)', () => {
  it('a fault lane on the SAME bounded target is started second, not last', async () => {
    const g = gated()
    const h = make(g.deliver, { limit: () => 2 })
    await h.outbox.enqueue(Array.from({ length: 50 }, (_, i) => input('bulk', 'shared', i)))
    h.advance(1)
    await h.outbox.enqueue([input('fault', 'shared', 0)])
    const drain = h.outbox.drainOnce()
    await Promise.resolve()
    await Promise.resolve()
    expect(g.started.indexOf('ev-fault-shared-0')).toBeLessThanOrEqual(1)
    g.releaseAll()
    await drain
  })

  it('a result arriving after an operator discard does not resurrect the row', async () => {
    const g = gated()
    const h = make(g.deliver)
    await h.outbox.enqueue([input('A', 'phone', 0)])
    const drain = h.outbox.drainOnce()
    await Promise.resolve()
    await Promise.resolve()
    await h.outbox.discardPending('A', 'discarded by operator')
    g.releaseAll()
    await drain
    const [row] = await h.outbox.queryHistory({ limit: 10 })
    expect(row?.status).toBe('dead')
    expect(h.outbox.pendingCount()).toBe(0)
  })

  it('a fold whose held rows were all discarded writes no summary', async () => {
    const h = make(async () => ({ ok: true }))
    await h.outbox.enqueue([input('A', 'phone', 1), input('A', 'phone', 2)])
    const held = h.outbox.pendingEntries().map((e) => e.id)
    await h.outbox.discardPending('A', 'discarded by operator')
    const id = await h.outbox.commitGrouped([input('A', 'phone', 90)], held)
    expect(id).toBeNull()
    expect(h.outbox.pendingCount()).toBe(0)
  })

  it('a row that failed and backs off is aged from its due time, not from its fire time', async () => {
    const h = make(async () => ({ ok: false, error: 'down', permanent: false }))
    await h.outbox.enqueue([input('bulk', 'scraper', 0)])
    h.advance(9 * 60_000)
    await h.outbox.drainOnce()
    h.advance(2 * 60_000)
    await h.outbox.drainOnce()
    expect(h.warns.filter((w) => w.message.includes('backlogged'))).toHaveLength(0)
  })

  it('past 500 pending rows a lane drops its OLDEST row, dead, and says so once', async () => {
    const h = make(async () => ({ ok: true }))
    await h.outbox.enqueue(Array.from({ length: 500 }, (_, i) => input('bulk', 'scraper', i)))
    h.advance(1)
    await h.outbox.enqueue([input('bulk', 'scraper', 500), input('bulk', 'scraper', 501)])
    expect(h.outbox.pendingCount()).toBe(500)
    const left = h.outbox.pendingEntries().map((e) => e.recordId)
    expect(left).not.toContain('ev-bulk-scraper-0')
    expect(left).not.toContain('ev-bulk-scraper-1')
    expect(left).toContain('ev-bulk-scraper-501')
    const dead = await h.outbox.queryHistory({ status: 'dead', limit: 10 })
    expect(dead.map((e) => e.lastError)).toEqual(['lane backlog cap', 'lane backlog cap'])
    expect(h.warns.filter((w) => w.message.includes('pending cap'))).toHaveLength(1)
  })

  it('another lane is not touched by a full lane', async () => {
    const h = make(async () => ({ ok: true }))
    await h.outbox.enqueue(Array.from({ length: 500 }, (_, i) => input('bulk', 'scraper', i)))
    await h.outbox.enqueue([input('fault', 'ops', 0)])
    expect(h.outbox.pendingCount()).toBe(501)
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

  it('a member whose summary row is gone dies, with a reason and a warn', async () => {
    const h = make(async () => ({ ok: true }))
    await h.outbox.enqueue([input('grp', 'phone', 1)])
    const id = h.outbox.pendingEntries()[0]?.id ?? ''
    await h.outbox.settleGrouped(id, 'no-such-summary')
    expect(h.outbox.getPending(id)).toBeUndefined()
    const [row] = await h.outbox.queryHistory({ status: 'dead', limit: 10 })
    expect(row?.lastError).toContain('gone')
    expect(h.warns.some((w) => w.message.includes('lost its summary'))).toBe(true)
  })

  it('an unreadable summary row leaves the member pending and warns', async () => {
    let failing = true
    const h = make(async () => ({ ok: true }), { failReads: () => failing })
    await h.outbox.enqueue([input('grp', 'phone', 1)])
    const id = h.outbox.pendingEntries()[0]?.id ?? ''
    await h.outbox.settleGrouped(id, 'some-summary')
    expect(h.outbox.getPending(id)?.status).toBe('pending')
    expect(h.warns.some((w) => w.message.includes('could not be read'))).toBe(true)
    failing = false
  })

  it('commitGrouped on a summary that is already terminal resolves the members', async () => {
    const h = make(async () => ({ ok: true }))
    await h.outbox.enqueue([input('grp', 'phone', 1)])
    const summary = input('grp', 'phone', 99)
    await h.outbox.commitGrouped([summary], [])
    await h.outbox.drainOnce()
    await h.outbox.enqueue([input('grp', 'phone', 2)])
    const held = h.outbox.pendingEntries().map((e) => e.id)
    await h.outbox.commitGrouped(
      [summary],
      held.filter((x) => x.includes('-2')),
    )
    const sent = await h.outbox.queryHistory({ status: 'sent', limit: 10 })
    expect(sent.some((e) => e.recordId.endsWith('-2'))).toBe(true)
  })

  it('with several summaries a member is sent only when all are, dead when one died', async () => {
    const h = make(async (_id, _t) => ({ ok: true }))
    await h.outbox.enqueue([input('grp', 'phone', 1)])
    const heldIds = h.outbox.pendingEntries().map((e) => e.id)
    await h.outbox.commitGrouped([input('grp', 'phone', 90), input('grp', 'tablet', 91)], heldIds)
    const member = heldIds[0] ?? ''
    await h.outbox.drainOnce()
    const rows = await h.outbox.queryHistory({ limit: 100 })
    expect(rows.find((e) => e.id === member)?.status).toBe('sent')
  })

  it('members stay pending while only one of two summaries is delivered', async () => {
    const h = make(async (_id, target) =>
      target === 'phone' ? { ok: true } : { ok: false, error: 'down', permanent: false },
    )
    await h.outbox.enqueue([input('grp', 'phone', 1)])
    const heldIds = h.outbox.pendingEntries().map((e) => e.id)
    await h.outbox.commitGrouped([input('grp', 'phone', 90), input('grp', 'tablet', 91)], heldIds)
    await h.outbox.drainOnce()
    expect(h.outbox.getPending(heldIds[0] ?? '')?.status).toBe('pending')
  })
})
