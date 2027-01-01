/**
 * The timeout of a data channel's sender (planning#1368), on the estimator of the real WebRTC stack
 * and on a channel that the door opened.
 *
 * Disarm: no floor of ours in `shortenTimeouts` -> "a second"; the first timeout left alone -> "before
 * a round trip"; the floor taken for a ceiling -> "a long path"; `shortenTimeouts`
 * not called when a channel is answered -> "a channel that is open"; the estimator not looked for
 * among the insides of the stack -> "a stack without"; `watchSender` not called when a channel is
 * answered, or the carrier's `facts` left out of the last line -> "a channel that is open"; the
 * stack's own handler not wrapped -> "counts each time".
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SocketRig } from '../../media-socket/__tests__/fixtures/socket-rig.js'
import { CHANNEL_TIMEOUT_FIRST_MS, CHANNEL_TIMEOUT_MIN_MS } from '../limits.js'
import { shortenTimeouts, watchSender } from '../retransmission-timeout.js'
import type { SctpRoundTrip } from '../werift-internals.js'
import { ChannelCaller, realWerift } from './fixtures/channel-client.js'
import { SctpWatch } from './fixtures/sctp-watch.js'

const callers: ChannelCaller[] = []
let rig: SocketRig | null = null
afterEach(async () => {
  await Promise.all(callers.splice(0).map((caller) => caller.close()))
  await rig?.stop()
  rig = null
})

/** The estimator of a real association, which nothing was sent on. */
function estimator(): SctpRoundTrip {
  const caller = new ChannelCaller()
  callers.push(caller)
  return caller.internals.sctp.association.rtt
}

const ms = (seconds: number): number => Math.round(seconds * 1000)

describe('how long the sender of a data channel waits before it sends again', () => {
  it('at home not a second, as the stack would: the floor is ours', () => {
    const untouched = estimator()
    untouched.updateRto(0.004)
    expect(ms(untouched.rto)).toBe(1000)

    const rtt = estimator()
    shortenTimeouts(rtt)
    rtt.updateRto(0.004)
    expect(ms(rtt.rto)).toBe(CHANNEL_TIMEOUT_MIN_MS)
    for (let sample = 0; sample < 20; sample += 1) rtt.updateRto(0.003 + (sample % 3) / 1000)
    expect(ms(rtt.rto)).toBe(CHANNEL_TIMEOUT_MIN_MS)
  })

  it('before a round trip was measured: not three seconds', () => {
    const rtt = estimator()
    expect(ms(rtt.rto)).toBe(3000)
    shortenTimeouts(rtt)
    expect(ms(rtt.rto)).toBe(CHANNEL_TIMEOUT_FIRST_MS)
  })

  it('a long path keeps what the stack measured: the floor never shortens that', () => {
    const [untouched, rtt] = [estimator(), estimator()]
    shortenTimeouts(rtt)
    for (const roundTrip of [0.9, 0.3, 0.8]) {
      untouched.updateRto(roundTrip)
      rtt.updateRto(roundTrip)
      expect(rtt.rto).toBe(untouched.rto)
      expect(ms(rtt.rto)).toBeGreaterThan(1000)
    }
  })

  it('a path that becomes short again comes down to the floor, not to a second', () => {
    const rtt = estimator()
    shortenTimeouts(rtt)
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
