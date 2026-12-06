/**
 * planning#986 — the drain is fair across (target, rule) lanes, parallel across targets,
 * reports a backlogged lane once, and a folded member follows its summary's outcome.
 */
import { describe, expect, it, vi } from 'vitest'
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

/** The same records, whose `putMany` waits until `open()` is called. */
function holdingPutMany<R extends object>(records: R): { records: R; open: () => void } {
  let open: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const wrapHandle = <H extends object>(handle: H): H =>
    new Proxy(handle, {
      get(target, prop) {
        const value = Reflect.get(target, prop)
        if (prop === 'putMany' && typeof value === 'function') {
          return async (...args: unknown[]) => {
            await gate
            return value.apply(target, args)
          }
        }
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  return {
    open,
    records: new Proxy(records, {
      get(target, prop) {
        const value = Reflect.get(target, prop)
        if (prop === 'kind' && typeof value === 'function') {
          return (...args: unknown[]) => wrapHandle(value.apply(target, args))
        }
        return typeof value === 'function' ? value.bind(target) : value
      },
    }),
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
    abandonMs?: number
    prepare?: () => Promise<void>
    deadlineMs?: number
    holdPutMany?: boolean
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
  const held = opts.holdPutMany === true ? holdingPutMany(world.records) : null
  const outbox = new NcOutbox({
    records:
      held !== null
        ? held.records
        : opts.failReads === undefined
          ? world.records
          : failingReads(world.records, opts.failReads),
    logger,
    deliver: (entry) => deliver(entry.recordId, entry.targetId),
    now: () => now,
    ...(opts.limit !== undefined ? { targetConcurrencyLimit: opts.limit } : {}),
    ...(opts.abandonMs !== undefined ? { deliveryAbandonMs: opts.abandonMs } : {}),
    ...(opts.prepare !== undefined ? { prepareDrain: opts.prepare } : {}),
    ...(opts.deadlineMs !== undefined ? { deliveryDeadlineMs: opts.deadlineMs } : {}),
  })
  return {
    outbox,
    warns,
    world,
    openWrites: () => held?.open(),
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
    // one tick starts rows up to the in-flight safety bound (256), the fault lane first among them
    expect(attempted.length).toBe(256)
    expect(h.warns.some((w) => w.message.includes('in-flight bound'))).toBe(true)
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

  it('a flood is never dropped by the outbox: 600 pending rows of one lane all stay pending', async () => {
    const h = make(async () => ({ ok: true }))
    await h.outbox.enqueue(Array.from({ length: 600 }, (_, i) => input('bulk', 'scraper', i)))
    expect(h.outbox.pendingCount()).toBe(600)
    expect(await h.outbox.queryHistory({ status: 'dead', limit: 10 })).toHaveLength(0)
  })
})

describe('delivery deadline and the discard window (planning#986)', () => {
  it('past the deadline the row stays in flight and its slot stays taken', async () => {
    vi.useFakeTimers()
    try {
      const started: string[] = []
      const h = make(
        (id) => {
          started.push(id)
          return new Promise<NcDeliverResult>(() => undefined)
        },
        { deadlineMs: 5_000, abandonMs: 60_000, limit: () => 1 },
      )
      await h.outbox.enqueue([input('A', 'phone', 0), input('B', 'phone', 0)])
      void h.outbox.drainOnce()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(h.warns.some((w) => /slow/.test(w.message))).toBe(true)
      h.advance(60_000)
      await vi.advanceTimersByTimeAsync(0)
      void h.outbox.drainOnce()
      await vi.advanceTimersByTimeAsync(0)
      // The slow row is still counted: neither it nor the second row was started again.
      expect(started).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a deliver that succeeds after the deadline is recorded sent once and not re-attempted', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      let late: (r: NcDeliverResult) => void = () => undefined
      const h = make(
        () => {
          calls += 1
          return new Promise<NcDeliverResult>((resolve) => {
            late = resolve
          })
        },
        { deadlineMs: 5_000, abandonMs: 60_000 },
      )
      await h.outbox.enqueue([input('A', 'phone', 0)])
      const run = h.outbox.drainOnce()
      await vi.advanceTimersByTimeAsync(10_000)
      h.advance(10 * 60_000)
      void h.outbox.drainOnce()
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toBe(1)
      late({ ok: true })
      await run
      await h.outbox.idle()
      expect(calls).toBe(1)
      expect(h.outbox.pendingCount()).toBe(0)
      expect(await h.outbox.queryHistory({ status: 'sent', limit: 10 })).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a deliver that fails after the deadline follows the normal retry path', async () => {
    vi.useFakeTimers()
    try {
      let late: (r: NcDeliverResult) => void = () => undefined
      const h = make(
        () =>
          new Promise<NcDeliverResult>((resolve) => {
            late = resolve
          }),
        { deadlineMs: 5_000, abandonMs: 60_000 },
      )
      await h.outbox.enqueue([input('A', 'phone', 0)])
      const run = h.outbox.drainOnce()
      await vi.advanceTimersByTimeAsync(10_000)
      late({ ok: false, error: 'boom', permanent: false })
      await run
      expect(h.outbox.pendingEntries()[0]?.attempts).toBe(1)
      expect(h.outbox.pendingEntries()[0]?.lastError).toBe('boom')
    } finally {
      vi.useRealTimers()
    }
  })

  it('after the abandon ceiling the slot is freed, the row retried, and a late settle ignored', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      let late: (r: NcDeliverResult) => void = () => undefined
      const h = make(
        () => {
          calls += 1
          return calls === 1
            ? new Promise<NcDeliverResult>((resolve) => {
                late = resolve
              })
            : Promise.resolve<NcDeliverResult>({ ok: true })
        },
        { deadlineMs: 5_000, abandonMs: 20_000, limit: () => 1 },
      )
      await h.outbox.enqueue([input('A', 'phone', 0)])
      const first = h.outbox.drainOnce()
      await vi.advanceTimersByTimeAsync(20_000)
      await first
      await h.outbox.idle()
      expect(h.warns.some((w) => /abandoned/.test(w.message))).toBe(true)
      const [failed] = h.outbox.pendingEntries()
      expect(failed?.attempts).toBe(1)
      expect(failed?.lastError).toMatch(/did not settle/)
      late({ ok: true })
      await vi.advanceTimersByTimeAsync(0)
      expect(h.outbox.pendingCount()).toBe(1)
      h.advance(10 * 60_000)
      await h.outbox.drainOnce()
      expect(calls).toBe(2)
      expect(h.outbox.pendingCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('the drain loads the limits before it applies them: a cold catalog starts exactly maxConcurrent', async () => {
    let limits: number | null = null
    const g = gated()
    const h = make(g.deliver, {
      limit: () => limits,
      prepare: async () => {
        limits = 1
      },
    })
    await h.outbox.enqueue(Array.from({ length: 5 }, (_, i) => input('A', 'phone', i)))
    const drain = h.outbox.drainOnce()
    await new Promise((r) => setTimeout(r, 0))
    expect(g.started).toHaveLength(1)
    g.releaseAll()
    await drain
  })

  it('an attempt finishing while a discard is writing cannot write over it', async () => {
    const g = gated()
    const h = make(g.deliver, { holdPutMany: true })
    await h.outbox.enqueue([input('A', 'phone', 0)])
    const drain = h.outbox.drainOnce()
    await Promise.resolve()
    await Promise.resolve()
    // Hold the discard's write open, and let the delivery finish inside that window.
    const discard = h.outbox.discardPending('A', 'discarded by operator')
    await Promise.resolve()
    g.releaseAll()
    await drain
    // The delivery finished inside the window and wrote nothing: no row says `sent`.
    expect(await h.outbox.queryHistory({ status: 'sent', limit: 10 })).toHaveLength(0)
    h.openWrites()
    await discard
    const [row] = await h.outbox.queryHistory({ limit: 10 })
    expect(row?.status).toBe('dead')
    expect(row?.lastError).toBe('discarded by operator')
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
