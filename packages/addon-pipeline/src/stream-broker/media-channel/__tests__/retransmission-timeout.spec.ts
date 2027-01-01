/**
 * The timeout of a data channel's sender (planning#1368), on the estimator of the real WebRTC stack
 * and on a channel that the door opened.
 *
 * Disarm: no floor of ours in `shortenTimeouts` -> "a second", "a path that becomes short again", "a
 * channel that is open"; the first wait shortened before a round trip is known -> "before a round
 * trip", "a round trip of 600 and of 1200 ms"; the wait not doubled when it runs out -> "a round
 * trip that becomes 1200 ms at once" (one that becomes 700 ms passes without the doubling, and is
 * not a spec for it), "two in a row", "doubles"; doubled from the first that runs out -> "one wait that ran out at home", "doubles"; the
 * count not begun anew by a measure -> "two in a row"; the doubling up to the ceiling of a measure
 * instead of its own -> "doubles", "a line that is cut"; a wait that a measure made longer brought
 * down to the end of the doubling -> "doubles"; the time an answer may be held back not added, or
 * the new value held under the stack's own -> "a round trip over a second", "a round trip of 600
 * and of 1200 ms"; no ceiling on what a measure sets -> "a round trip over a second";
 * `shortenTimeouts` not called when a channel is answered -> "a channel that is open"; the
 * estimator, or one of its two measures, not looked for among the insides of the stack -> "a stack
 * without"; a measure that kept no round trip not told, or the door not ending the channel on it ->
 * "a stack that keeps no round trip"; `watchSender` not called when a channel is answered, or the
 * carrier's `facts` left out of the last line -> "a channel that is open"; the stack's own handler
 * not wrapped -> "counts each time".
 *
 * The three specs on a line of ours run in real time, 8 to 11 s each, on two ends of the real stack:
 * the stack reads more clocks than a runner can move together.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SocketRig } from '../../media-socket/__tests__/fixtures/socket-rig.js'
import { PEER_STALLED_MS } from '../../media-session/limits.js'
import {
  CHANNEL_ANSWER_HELD_MS,
  CHANNEL_TIMEOUT_DOUBLED_MAX_MS,
  CHANNEL_TIMEOUT_MAX_MS,
  CHANNEL_TIMEOUT_MIN_MS,
} from '../limits.js'
import { shortenTimeouts, watchSender } from '../retransmission-timeout.js'
import type { SctpAssociation } from '../werift-internals.js'
import { ChannelCaller, realWerift } from './fixtures/channel-client.js'
import { DelayedPair, sctpMakerOf } from './fixtures/delayed-pair.js'
import { SctpWatch } from './fixtures/sctp-watch.js'

const callers: ChannelCaller[] = []
const pairs: DelayedPair[] = []
let rig: SocketRig | null = null
afterEach(async () => {
  await Promise.all(pairs.splice(0).map((pair) => pair.stop()))
  await Promise.all(callers.splice(0).map((caller) => caller.close()))
  await rig?.stop()
  rig = null
})

/** A real association, which nothing was sent on. */
function association(): SctpAssociation {
  const caller = new ChannelCaller()
  callers.push(caller)
  return caller.internals.sctp.association
}

/** Its estimator, as the stack made it. */
const estimator = (): SctpAssociation['rtt'] => association().rtt

/** A stack that keeps its round trips never calls this. */
const unmeasured = (): never => {
  throw new Error('a round trip was taken and none kept')
}

/** An association whose sender waits as a channel's does. */
function shortenedWhole(): SctpAssociation {
  const made = association()
  shortenTimeouts(made, unmeasured)
  return made
}

/** Its estimator. */
const shortened = (): SctpAssociation['rtt'] => shortenedWhole().rtt

/** The same round trip so often that nothing of its variation is left. */
function settles(rtt: SctpAssociation['rtt'], roundTrip: number): void {
  for (let sample = 0; sample < 200; sample += 1) rtt.updateRto(roundTrip)
}

const passes = (forMs: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, forMs)
  })

/**
 * Two ends of the real stack on a line that loses nothing, under a stream of 120 KB/s, in real
 * time: the stack reads more clocks than a runner can move together.
 * @param shortens the sender waits as a channel's does; else as the stack alone.
 */
async function streamOver(oneWayMs: number, shortens = true): Promise<DelayedPair> {
  const caller = new ChannelCaller()
  callers.push(caller)
  const pair = new DelayedPair(sctpMakerOf(caller.internals.sctp), oneWayMs)
  pairs.push(pair)
  if (shortens) shortenTimeouts(pair.sender.association, unmeasured)
  await pair.start()
  pair.streams(2400, 20)
  return pair
}

const ms = (seconds: number): number => Math.round(seconds * 1000)

describe('how long the sender of a data channel waits before it sends again', () => {
  it('at home not a second, as the stack would: the floor is ours', () => {
    const untouched = estimator()
    untouched.updateRto(0.004)
    expect(ms(untouched.rto)).toBe(1000)

    const rtt = shortened()
    rtt.updateRto(0.004)
    expect(ms(rtt.rto)).toBe(CHANNEL_TIMEOUT_MIN_MS)
    for (let sample = 0; sample < 20; sample += 1) rtt.updateRto(0.003 + (sample % 3) / 1000)
    expect(ms(rtt.rto)).toBe(CHANNEL_TIMEOUT_MIN_MS)
  })

  it("before a round trip was measured the wait is the stack's: the path is not known yet", () => {
    expect(ms(shortened().rto)).toBe(3000)
  })

  it('a round trip over a second: the wait is still 200 ms over it, at any length under the ceiling', () => {
    const untouched = estimator()
    settles(untouched, 1.2)
    expect(ms(untouched.rto)).toBe(1200)

    const rtt = shortened()
    for (const roundTrip of [0.7, 0.9, 1.2, 5]) {
      settles(rtt, roundTrip)
      expect(ms(rtt.rto)).toBe(ms(roundTrip) + CHANNEL_ANSWER_HELD_MS)
    }
    settles(rtt, 70)
    expect(ms(rtt.rto)).toBe(CHANNEL_TIMEOUT_MAX_MS)
  })

  it('a round trip of 600 and of 1200 ms: no wait runs out, and it carries what the stack alone does', async () => {
    const runs = await Promise.all(
      [300, 600].map(async (oneWayMs) => {
        const [pair, alone] = await Promise.all([streamOver(oneWayMs), streamOver(oneWayMs, false)])
        return { oneWayMs, pair, alone, watched: watchSender(pair.sender.association) }
      }),
    )
    await passes(7_000)
    for (const { oneWayMs, pair, alone, watched } of runs) {
      // A wait that ran out under the round trip would have closed the window at the start, and
      // sent again before its answer no packet is ever measured.
      expect(watched().timeouts).toBe(0)
      // Never under the round trip and the time an answer may be held back, less a runner's timers.
      expect(watched().timeoutMs).toBeGreaterThanOrEqual(2 * oneWayMs + CHANNEL_ANSWER_HELD_MS - 20)
      expect(alone.delivered).toBeGreaterThan(oneWayMs === 300 ? 100 : 20)
      expect(pair.delivered).toBeGreaterThan(alone.delivered * 0.8)
    }
  }, 20_000)

  it('a round trip that becomes 1200 ms at once: the wait runs out a few times, then it is over the round trip', async () => {
    const pair = await streamOver(2)
    const watched = watchSender(pair.sender.association)
    await passes(1_500)
    expect(watched()).toMatchObject({ timeoutMs: CHANNEL_TIMEOUT_MIN_MS, timeouts: 0 })
    pair.oneWayMs = 600
    await passes(8_000)
    const { timeoutMs, timeouts, windowBytes } = watched()
    // Not doubled, it stays under the round trip and runs out for as long as the path is that long.
    expect(timeoutMs).toBeGreaterThanOrEqual(1200 + CHANNEL_ANSWER_HELD_MS - 20)
    // Each one closes the sender's window to one packet: it has to open again.
    expect(timeouts).toBeLessThanOrEqual(4)
    expect(windowBytes).toBeGreaterThan(6_000)
  }, 20_000)

  it('a line that is cut for 3.5 and for 7 s: the channel moves again within 2 s of its return, before a session is ended', async () => {
    const backs = await Promise.all(
      [3_500, 7_000].map(async (cutMs) => {
        const pair = await streamOver(2)
        await passes(1_500)
        pair.isCut = true
        await passes(cutMs)
        const had = pair.delivered
        pair.isCut = false
        const at = performance.now()
        await vi.waitFor(() => expect(pair.delivered).toBeGreaterThan(had), {
          timeout: 8_000,
          interval: 10,
        })
        return { cutMs, backMs: performance.now() - at }
      }),
    )
    for (const { cutMs, backMs } of backs) {
      expect(backMs).toBeLessThanOrEqual(CHANNEL_TIMEOUT_DOUBLED_MAX_MS + 100)
      expect(cutMs + backMs).toBeLessThan(PEER_STALLED_MS)
    }
  }, 30_000)

  it('one wait that ran out at home is not doubled: a packet lost twice is no long path', async () => {
    const pair = await streamOver(2)
    await passes(300)
    const { rtt, sender } = pair.sender.association
    expect(ms(rtt.rto)).toBe(CHANNEL_TIMEOUT_MIN_MS)
    sender.timer3Expired()
    expect(ms(rtt.rto)).toBe(CHANNEL_TIMEOUT_MIN_MS)
  })

  it('two in a row are: and the next answer brings the floor back', async () => {
    const pair = await streamOver(2)
    await passes(300)
    const { rtt, sender } = pair.sender.association
    sender.timer3Expired()
    sender.timer3Expired()
    expect(ms(rtt.rto)).toBe(2 * CHANNEL_TIMEOUT_MIN_MS)
    // What was on its way is sent again and not measured; the first message after it is.
    await vi.waitFor(() => expect(ms(rtt.rto)).toBe(CHANNEL_TIMEOUT_MIN_MS))
    // Counted anew from a round trip that was measured.
    sender.timer3Expired()
    expect(ms(rtt.rto)).toBe(CHANNEL_TIMEOUT_MIN_MS)
  })

  it('doubles from the second in a row, up to 2 s and not to the ceiling of a measure', () => {
    const made = shortenedWhole()
    const runsOut = (times: number): readonly number[] =>
      Array.from({ length: times }, () => {
        made.sender.timer3Expired()
        return ms(made.rtt.rto)
      })
    // The stack's own first wait is neither doubled nor brought down.
    expect(runsOut(3)).toEqual([3000, 3000, 3000])
    made.rtt.updateRto(0.004)
    expect(runsOut(7)).toEqual([400, 800, 1600, 2000, 2000, 2000, 2000])
    expect(CHANNEL_TIMEOUT_DOUBLED_MAX_MS).toBe(2000)
    // Nor is one that a measure made longer.
    settles(made.rtt, 5)
    expect(runsOut(3)).toEqual([5200, 5200, 5200])
  })

  it('a path that becomes short again comes down to the floor, not to a second', () => {
    const rtt = shortened()
    rtt.updateRto(0.9)
    for (let sample = 0; sample < 60; sample += 1) rtt.updateRto(0.004)
    expect(ms(rtt.rto)).toBe(CHANNEL_TIMEOUT_MIN_MS)
  })

  it('a stack without that estimator is not the one a channel is made with', () => {
    const caller = new ChannelCaller()
    callers.push(caller)
    const { association } = caller.internals.sctp
    // One of its two measures kept under another name, or not as a number.
    for (const measure of ['srtt', 'rttvar']) {
      Reflect.deleteProperty(association.rtt, measure)
      expect(() => caller.internals).toThrow('other insides')
      Reflect.defineProperty(association.rtt, measure, { value: '4 ms', configurable: true })
      expect(() => caller.internals).toThrow('other insides')
      Reflect.defineProperty(association.rtt, measure, { value: undefined, writable: true })
      expect(caller.internals.sctp.association).toBe(association)
    }
    Reflect.deleteProperty(association, 'rtt')
    expect(() => caller.internals).toThrow('other insides')
  })

  it('a stack that keeps no round trip is told of, and the door ends the channel', async () => {
    const made = association()
    made.rtt.updateRto = () => undefined
    const told = vi.fn()
    shortenTimeouts(made, told)
    made.rtt.updateRto(0.004)
    expect(told).toHaveBeenCalledTimes(1)
    // The wait is the stack's own, not a shorter one of ours.
    expect(ms(made.rtt.rto)).toBe(3000)

    rig = new SocketRig('data-channel')
    const watch = new SctpWatch(true)
    rig.werift = async () => watch.of(await realWerift())
    await rig.start()
    const client = await rig.dialChannel()
    // The first packet of the hub that is answered is measured: the channel is just open.
    await vi.waitFor(() => expect(client.line.ended).toBe(true))
    expect(rig.lines('media session ended')).toMatchObject([
      { meta: { detail: 'the stack keeps no round trip' } },
    ])
  })

  it('a channel that is open has it', async () => {
    const watch = new SctpWatch()
    rig = new SocketRig('data-channel')
    rig.werift = async () => watch.of(await realWerift())
    await rig.start()
    const client = await rig.dialChannel()
    client.page.say({ t: 'hello', caps: [] })
    client.open(1, 101)
    await vi.waitFor(() => expect(client.page.units(1).length).toBeGreaterThan(3))
    expect(watch.waitsMs).toEqual([CHANNEL_TIMEOUT_MIN_MS])
    client.line.hangUp()
    await vi.waitFor(() => expect(rig?.lines('media session ended')).toHaveLength(1))
    const line = rig.lines('media session ended')[0]?.meta['line']
    expect(line).toMatchObject({ timeoutMs: CHANNEL_TIMEOUT_MIN_MS, timeouts: 0 })
    expect(line).toMatchObject({
      windowBytes: expect.toSatisfy((bytes: number) => bytes > 1000),
      onTheWayBytes: expect.toSatisfy((bytes: number) => bytes >= 0),
      clientRoomBytes: expect.toSatisfy((bytes: number) => bytes > 1000),
    })
  })

  it('counts each time the wait ran out', () => {
    const caller = new ChannelCaller()
    callers.push(caller)
    const { association } = caller.internals.sctp
    const now = watchSender(association)
    expect(now().timeouts).toBe(0)
    association.sender.timer3Expired()
    association.sender.timer3Expired()
    expect(now()).toMatchObject({ timeouts: 2, timeoutMs: 3000, onTheWayBytes: 0 })
  })
})
