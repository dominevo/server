/**
 * The timeout of a data channel's sender (planning#1368), on the estimator of the real WebRTC stack
 * and on a channel that the door opened.
 *
 * Disarm: no floor of ours in `shortenTimeouts` -> "a second", "a path that becomes short again", "a
 * channel that is open"; the first wait shortened before a round trip is known -> "before a round
 * trip", "a round trip longer than the floor"; the wait not doubled when it runs out -> "a path that
 * becomes long at once", "two in a row", "doubles"; doubled from the first that runs out -> "one wait
 * that ran out at home", "doubles"; the count not begun anew by a measure -> "two in a row"; the
 * doubling without a ceiling -> "doubles"; the time an answer may be held back not added -> "a round trip longer than the
 * floor"; `shortenTimeouts` not called when a channel is answered -> "a channel that is open"; the
 * estimator not looked for among the insides of the stack -> "a stack without"; `watchSender` not
 * called when a channel is answered, or the carrier's `facts` left out of the last line -> "a
 * channel that is open"; the stack's own handler not wrapped -> "counts each time".
 *
 * The two specs of a long path run in real time, about 7 s each, on two ends of the real stack
 * joined by a line of ours: the stack reads more clocks than a runner can move together.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SocketRig } from '../../media-socket/__tests__/fixtures/socket-rig.js'
import { CHANNEL_TIMEOUT_MAX_MS, CHANNEL_TIMEOUT_MIN_MS } from '../limits.js'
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

/** The estimator of an association whose sender waits as a channel's does. */
function shortened(): SctpAssociation['rtt'] {
  const made = association()
  shortenTimeouts(made)
  return made.rtt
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
  if (shortens) shortenTimeouts(pair.sender.association)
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
    const made = association()
    shortenTimeouts(made)
    expect(ms(made.rtt.rto)).toBe(3000)
  })

  it('a round trip longer than the floor: no wait runs out, and it carries what the stack alone does', async () => {
    const [pair, alone] = await Promise.all([streamOver(300), streamOver(300, false)])
    const watched = watchSender(pair.sender.association)
    await passes(6_000)
    // A wait that ran out under the round trip would have closed the window at the start, and
    // sent again before its answer no packet is ever measured.
    expect(watched().timeouts).toBe(0)
    expect(watched().timeoutMs).toBeGreaterThanOrEqual(800)
    expect(alone.delivered).toBeGreaterThan(100)
    expect(pair.delivered).toBeGreaterThan(alone.delivered * 0.8)
  }, 20_000)

  it('a path that becomes long at once: the wait runs out two or three times, then it is over the round trip', async () => {
    const pair = await streamOver(2)
    const watched = watchSender(pair.sender.association)
    await passes(1_500)
    expect(watched()).toMatchObject({ timeoutMs: CHANNEL_TIMEOUT_MIN_MS, timeouts: 0 })
    pair.oneWayMs = 350
    await passes(7_000)
    const { timeoutMs, timeouts, windowBytes } = watched()
    expect(timeoutMs).toBeGreaterThanOrEqual(900)
    // Each one closes the sender's window to one packet: it has to open again.
    expect(timeouts).toBeLessThanOrEqual(3)
    expect(windowBytes).toBeGreaterThan(6_000)
  }, 20_000)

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

  it('doubles each time it runs out again, and never over the ceiling', () => {
    const made = association()
    shortenTimeouts(made)
    const waits = Array.from({ length: 7 }, () => {
      made.sender.timer3Expired()
      return ms(made.rtt.rto)
    })
    expect(waits.slice(0, 4)).toEqual([3000, 6000, 12_000, 24_000])
    expect(waits.at(-1)).toBe(CHANNEL_TIMEOUT_MAX_MS)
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
    Reflect.deleteProperty(caller.internals.sctp.association, 'rtt')
    expect(() => caller.internals).toThrow('other insides')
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
