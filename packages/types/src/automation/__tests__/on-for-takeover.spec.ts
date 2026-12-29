/**
 * A hold takes over the off the hub's own timer owes the same device (D1315), in every order the
 * timer's off, the device's report of it and the timer's answer can arrive in. One rule for all:
 * a device that ends up on has somebody who owes its off.
 */
import { describe, expect, it } from 'vitest'
import { ON_FOR_SETTLE_MS, type OnForHold, OnForHolds } from '../on-for.js'

const LAMP = 7
const MIN = 60_000

/** The three calls a takeover waits for, and the time after it. */
const GAPS = ['persist', 'release', 'second on', 'after'] as const
type Gap = (typeof GAPS)[number]
interface Rig {
  readonly holds: OnForHolds<number>
  lampOn: boolean
  timerOwes: boolean
  failOn: boolean
  readonly sent: string[]
  stored: readonly OnForHold[]
  readonly timers: ReadonlyMap<number, unknown>
  readonly report: (on: boolean) => void
  /** The hub's timer sends its off, and owes nothing more. */
  readonly timerFires: () => void
  readonly trigger: () => Promise<string>
  readonly advance: (ms: number) => Promise<void>
}
type Plan = Partial<Record<Gap, (r: Rig) => void>>

function rig(plan: Plan = {}, answers: 'truly' | 'with an error' = 'truly'): Rig {
  let now = 1_000_000
  let seq = 0
  let plans = plan
  const timers = new Map<number, { readonly at: number; readonly fn: () => void }>()
  const play = (gap: Gap): void => {
    const act = plans[gap]
    plans = { ...plans, [gap]: undefined }
    act?.(out)
  }
  const holds = new OnForHolds<number>({
    timers: {
      now: () => now,
      set: (fn, ms) => {
        seq += 1
        timers.set(seq, { at: now + ms, fn })
        return seq
      },
      clear: (handle) => void timers.delete(handle),
    },
    readOn: async () => out.lampOn,
    send: async (_deviceId, actionId) => {
      out.sent.push(actionId)
      if (out.failOn && actionId === 'switch.on') {
        play('second on')
        throw new Error('no answer')
      }
      out.lampOn = actionId === 'switch.on'
      if (out.lampOn) play('second on')
    },
    persist: async (list) => {
      out.stored = list
      play('persist')
    },
    timedOff: {
      pending: async () => out.timerOwes,
      release: async () => {
        play('release')
        const released = out.timerOwes
        if (answers === 'with an error') throw new Error('no answer')
        out.timerOwes = false
        return released
      },
    },
  })
  const out: Rig = {
    holds,
    lampOn: true,
    timerOwes: true,
    failOn: false,
    sent: [],
    stored: [],
    timers,
    report: (on: boolean) => holds.observe(LAMP, 'switch', on),
    timerFires: () => {
      out.lampOn = false
      out.timerOwes = false
    },
    trigger: async () => {
      const outcome = await holds.trigger(LAMP, 'switch.on', 5 * MIN)
      play('after')
      return outcome
    },
    advance: async (ms: number) => {
      const end = now + ms
      for (;;) {
        const next = [...timers.entries()]
          .filter(([, t]) => t.at <= end)
          .toSorted((a, b) => a[1].at - b[1].at)[0]
        if (next === undefined) break
        timers.delete(next[0])
        now = next[1].at
        next[1].fn()
        await holds.idle()
      }
      now = end
    },
  }
  return out
}

/** On now, so held, stored and armed; and off when the time is up. */
async function expectOwed(r: Rig): Promise<void> {
  expect(r.lampOn).toBe(true)
  expect(r.holds.list()).toHaveLength(1)
  expect(r.stored).toHaveLength(1)
  expect(r.timers.size).toBe(1)
  await r.advance(5 * MIN)
  expect(r.lampOn).toBe(false)
  expect(r.holds.list()).toEqual([])
}

const at = (gap: Gap): number => GAPS.indexOf(gap)
/** The timer fires in one gap; its off is reported in that gap or a later one; a report of the
 *  state before the off can still come in any gap up to then. */
const ORDERS = (['persist', 'release'] as const).flatMap((fires) =>
  GAPS.filter((reported) => at(reported) >= at(fires)).flatMap((reported) =>
    [null, ...GAPS.filter((stale) => at(stale) <= at(reported))].map(
      (stale) => [fires, reported, stale] as const,
    ),
  ),
)

describe('a hold takes over a timed off that fires meanwhile', () => {
  it.each(ORDERS)('fires at %s, off reported at %s, an old "on" at %s', async (fires, off, old) => {
    const step = (gap: Gap) => (r: Rig) => {
      if (gap === fires) r.timerFires()
      if (gap === old) r.report(true)
      if (gap === off) r.report(false)
    }
    const r = rig(Object.fromEntries(GAPS.map((gap) => [gap, step(gap)])))
    expect(await r.trigger()).toBe('taken-over')
    expect(r.sent).toEqual(['switch.on'])
    r.report(true)
    await expectOwed(r)
  })

  it('a person who turns it off afterwards ends the hold', async () => {
    const r = rig({
      release: (x) => {
        x.timerFires()
        x.report(false)
      },
    })
    await r.trigger()
    r.report(true)
    r.lampOn = false
    r.report(false)
    expect(r.holds.list()).toEqual([])
    expect(r.timers.size).toBe(0)
  })

  /** The second on failed: nobody can tell one that never arrived from one that is late. */
  describe('a second on that failed leaves the hold', () => {
    const failing = async (during: (r: Rig) => void = () => undefined): Promise<Rig> => {
      const r = rig({
        release: (x) => {
          x.timerFires()
          x.report(false)
        },
        'second on': during,
      })
      r.failOn = true
      expect(await r.trigger()).toBe('taken-over')
      return r
    }

    it.each([1_000, 12_000, 2 * MIN])('the lamp reports on %s ms after it', async (late) => {
      const r = await failing()
      await r.advance(late)
      r.lampOn = true
      r.report(true)
      expect(r.holds.list()).toHaveLength(1)
      await r.advance(5 * MIN)
      expect(r.lampOn).toBe(false)
    })

    it('the lamp reports on during the call, and again later', async () => {
      const r = await failing((x) => {
        x.lampOn = true
        x.report(true)
      })
      await r.advance(12_000)
      r.report(true)
      expect(r.holds.list()).toHaveLength(1)
      await r.advance(5 * MIN)
      expect(r.lampOn).toBe(false)
    })

    it('the lamp stays off: the hold ends by itself', async () => {
      const r = await failing()
      await r.advance(5 * MIN)
      expect(r.holds.list()).toEqual([])
      expect(r.stored).toEqual([])
      expect(r.lampOn).toBe(false)
    })
  })

  it('the off reported long after it, past an old "on": still owed', async () => {
    const r = rig({
      release: (x) => x.timerFires(),
      after: (x) => x.report(true),
    })
    await r.trigger()
    await r.advance(ON_FOR_SETTLE_MS + 1_000)
    r.report(false)
    r.report(true)
    await expectOwed(r)
  })

  it('the timer off is reported before our on: a later off is a person, and ends the hold', async () => {
    const r = rig({
      release: (x) => x.timerFires(),
      after: (x) => {
        x.report(false)
        x.report(true)
      },
    })
    await r.trigger()
    expect(r.holds.list()).toHaveLength(1)
    r.lampOn = false
    r.report(false)
    expect(r.holds.list()).toEqual([])
  })

  it('on again before the answer: whose on it is cannot be told, so its off is owed', async () => {
    const r = rig({
      release: (x) => {
        x.timerFires()
        x.report(false)
        x.lampOn = true
        x.report(true)
      },
    })
    expect(await r.trigger()).toBe('taken-over')
    r.report(true)
    await expectOwed(r)
  })

  it('stopped before the answer: nothing is turned on by a block that is gone', async () => {
    const r = rig({
      release: (x) => {
        x.timerFires()
        x.report(false)
        x.holds.dispose()
      },
    })
    await r.trigger()
    expect(r.sent).toEqual([])
    expect(r.lampOn).toBe(false)
  })
})

describe('a hold takes over a timed off that was still pending', () => {
  it('no report: the hold owes the off', async () => {
    const r = rig()
    expect(await r.trigger()).toBe('taken-over')
    expect(r.sent).toEqual([])
    await expectOwed(r)
  })

  it('off and on for a time again before the answer: the off that was taken over is owed', async () => {
    const r = rig({
      release: (x) => {
        x.report(false)
        x.report(true)
      },
    })
    await r.trigger()
    await expectOwed(r)
  })

  it('off reported, and the on of a new timed run only after the answer: still owed', async () => {
    const r = rig({ release: (x) => x.report(false), after: (x) => x.report(true) })
    await r.trigger()
    await expectOwed(r)
  })

  it('off reported, and on again much later: still owed', async () => {
    const r = rig({
      release: (x) => {
        x.lampOn = false
        x.report(false)
      },
    })
    await r.trigger()
    expect(r.sent).toEqual([])
    await r.advance(ON_FOR_SETTLE_MS + 1_000)
    r.lampOn = true
    r.report(true)
    await r.advance(5 * MIN)
    expect(r.lampOn).toBe(false)
  })

  it.each([true, false])('the answer is an error, the timer fired: %s', async (fired) => {
    const r = rig(
      {
        release: (x) => {
          if (!fired) return
          x.timerFires()
          x.report(false)
        },
      },
      'with an error',
    )
    await r.trigger()
    expect(r.sent).toEqual([])
    if (!fired) await expectOwed(r)
    else expect(r.lampOn).toBe(false)
  })
})
