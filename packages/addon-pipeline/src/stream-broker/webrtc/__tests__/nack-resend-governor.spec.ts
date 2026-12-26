import { describe, expect, it } from 'vitest'
import { NACK_BUDGET_BURST, NackResendGovernor } from '../nack-resend-governor'

function make(budgeted: boolean) {
  let now = 1_000
  /** What the library's 4096-slot history holds. */
  const slots = new Map<number, number>()
  const governor = new NackResendGovernor({
    now: () => now,
    budgeted,
    holds: (seq) => slots.get(seq % 4_096) === seq,
  })
  let seq = 0
  let rtpTs = 0
  return {
    governor,
    advance: (ms: number) => {
      now += ms
    },
    startAt: (first: number) => {
      seq = first
    },
    /** Send one access unit of `count` packets; returns their sequence numbers. */
    send: (count: number, keyframe = false, live = true): number[] => {
      rtpTs += 3_000
      return Array.from({ length: count }, (_, i) => {
        const current = seq
        slots.set(current % 4_096, current)
        governor.onPacketSent({ seq: current, rtpTs, marker: i === count - 1, keyframe, live })
        seq = (seq + 1) & 0xffff
        return current
      })
    },
  }
}

describe('NackResendGovernor (planning#1346)', () => {
  it('serves packets from before a keyframe while the budget is not short', () => {
    const g = make(true)
    const old = g.send(20)
    g.send(110, true)
    expect(g.governor.decide(old).granted).toEqual(old)
  })

  it('when short, drops what precedes the newest keyframe, then keeps the newest', () => {
    const g = make(true)
    const old = g.send(100)
    const fresh = [...g.send(110, true), ...g.send(100)]
    const decision = g.governor.decide([...old, ...fresh])
    expect(decision.granted).toEqual(fresh.slice(-NACK_BUDGET_BURST))
    expect(decision.suppressed).toEqual({
      interval: 0,
      count: 0,
      stale: 100,
      budget: 210 - NACK_BUDGET_BURST,
      unavailable: 0,
    })
  })

  it('a keyframe still being sent makes nothing stale', () => {
    const g = make(true)
    const old = g.send(200)
    g.governor.onPacketSent({ seq: 200, rtpTs: 1, marker: false, keyframe: true, live: true })
    expect(g.governor.decide(old).suppressed.stale).toBe(0)
  })

  it('refills with live packets only, a quarter each', () => {
    const g = make(true)
    g.governor.decide(g.send(300))
    g.send(200, true, false) // a cached keyframe sent again earns nothing
    expect(g.governor.decide(g.send(10, false, false)).granted).toHaveLength(0)
    const more = g.send(40)
    expect(g.governor.decide(more).granted).toEqual(more.slice(-10))
  })

  it('works across the sequence wrap, where the library lists numbers past 65535', () => {
    const g = make(true)
    g.startAt(65_530)
    const sent = g.send(12)
    expect(sent.at(-1)).toBe(5)
    expect(g.governor.decide([65_534, 65_535, 65_536, 65_537]).granted).toEqual([
      65_534, 65_535, 0, 1,
    ])
  })

  it('a replay that goes back to older numbers does not hide the newer ones', () => {
    const g = make(true)
    const sent = g.send(300)
    g.startAt(100)
    g.send(10)
    // Short of budget: newest first still means the highest numbers.
    expect(g.governor.decide(sent).granted).toEqual(sent.slice(-NACK_BUDGET_BURST))
  })

  it('refuses what was never sent or has left the 4096-packet history', () => {
    const g = make(false)
    const [first] = g.send(1)
    g.send(4_096)
    const decision = g.governor.decide([first!, 10_000])
    expect(decision.granted).toEqual([])
    expect(decision.suppressed.unavailable).toBe(2)
  })

  it('a reused sequence number starts with a clean count', () => {
    const g = make(false)
    g.send(1)
    for (let i = 0; i < 5; i++) {
      g.governor.decide([0])
      g.advance(100)
    }
    expect(g.governor.decide([0]).suppressed.count).toBe(1)
    g.send(65_536)
    expect(g.governor.decide([0]).granted).toEqual([0])
  })
})
