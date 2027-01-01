/**
 * The data channel as a carrier (planning#1368, D1283): what the client has is what it acknowledged.
 *
 * Disarm: `confirmed` at the send -> "confirms a message when"; no bound in `send` -> "stops taking";
 * the channel ended at once in `close` -> "ends after the goodbye arrived"; `isHeard` always true ->
 * "not heard for a whole period"; `facts` without the channel's word -> "where its sender stands".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DataChannelCarrier } from '../data-channel-carrier.js'
import {
  CHANNEL_BUFFER_MAX_BYTES,
  CHANNEL_CLOSE_GRACE_MS,
  CHANNEL_GONE_MS,
  CHANNEL_SILENCE_CHECK_MS,
} from '../limits.js'
import type { ChannelSender, ReliableChannel } from '../reliable-channel.js'

/** Every message is one packet; the client acknowledges when the spec says so. */
class ModelChannel implements ReliableChannel {
  readonly sent: (string | Uint8Array)[] = []
  acknowledged = -1
  ended = 0
  destroyed = 0

  send(message: string | Uint8Array): number {
    this.sent.push(message)
    return this.sent.length - 1
  }
  has(packet: number): boolean {
    return packet <= this.acknowledged
  }
  end(): void {
    this.ended += 1
  }
  destroy(): void {
    this.destroyed += 1
  }
  sender(): ChannelSender {
    return { timeoutMs: 400, timeouts: 3, windowBytes: 1200, onTheWayBytes: 9, clientRoomBytes: 0 }
  }
}

const make = () => {
  const channel = new ModelChannel()
  const events = {
    confirmed: vi.fn<(total: number) => void>(),
    text: vi.fn<(message: string) => void>(),
    binary: vi.fn<(message: Buffer) => void>(),
    lost: vi.fn<(detail: string) => void>(),
  }
  const carrier = new DataChannelCarrier(channel, events)
  const acknowledge = (packet: number): void => {
    channel.acknowledged = packet
    carrier.arrived()
  }
  return { channel, carrier, events, acknowledge }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('the data channel carrier', () => {
  it('says where its sender stands, for the last line of the connection', () => {
    const { carrier, channel } = make()
    expect(carrier.facts()).toEqual(channel.sender())
  })

  it('confirms a message when all of it was acknowledged, the last one too, in bytes', () => {
    const { carrier, events, acknowledge } = make()
    carrier.send('è')
    carrier.send(new Uint8Array(100))
    expect(events.confirmed).not.toHaveBeenCalled()
    acknowledge(-1)
    expect(events.confirmed).not.toHaveBeenCalled()
    acknowledge(0)
    expect(events.confirmed).toHaveBeenLastCalledWith(2)
    acknowledge(1)
    expect(events.confirmed).toHaveBeenLastCalledWith(102)
  })

  it('stops taking what the client does not acknowledge', () => {
    const { carrier, channel, acknowledge } = make()
    carrier.send(new Uint8Array(CHANNEL_BUFFER_MAX_BYTES))
    expect(() => carrier.send('x')).toThrow()
    expect(channel.sent).toHaveLength(1)
    acknowledge(0)
    expect(() => carrier.send('x')).not.toThrow()
  })

  it('ends after the goodbye arrived', () => {
    const { carrier, channel, events, acknowledge } = make()
    carrier.send('bye')
    carrier.close('access-changed')
    expect(channel.ended).toBe(0)
    acknowledge(0)
    expect(channel.ended).toBe(1)
    carrier.text('late')
    carrier.lost('closed')
    expect(events.text).not.toHaveBeenCalled()
    expect(events.lost).not.toHaveBeenCalled()
  })

  it('is cut when the goodbye does not arrive', () => {
    const { carrier, channel } = make()
    carrier.send('bye')
    carrier.close('peer-stalled')
    vi.advanceTimersByTime(CHANNEL_CLOSE_GRACE_MS)
    expect(channel).toMatchObject({ ended: 0, destroyed: 1 })
  })

  it('is freed at once when there is nothing to say', () => {
    const { carrier, channel } = make()
    carrier.close(null)
    expect(channel.destroyed).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  describe('when its place is needed', () => {
    it('gives up a client that has not answered to what was sent', () => {
      const { carrier, channel, events } = make()
      carrier.send('one')
      vi.advanceTimersByTime(CHANNEL_GONE_MS - 1)
      expect(carrier.giveUpIfGone()).toBe(false)
      vi.advanceTimersByTime(1)
      expect(carrier.giveUpIfGone()).toBe(true)
      expect(events.lost).toHaveBeenCalledExactlyOnceWith('gone, and its place is needed')
      expect(channel.destroyed).toBe(1)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('keeps a slow one that is heard, and a quiet one that was sent nothing or only just now', () => {
      const slow = make()
      slow.carrier.send('a picture')
      const quiet = make()
      for (let ms = 0; ms < 3 * CHANNEL_GONE_MS; ms += 1_000) {
        vi.advanceTimersByTime(1_000)
        slow.carrier.heard()
      }
      quiet.carrier.send('the first word for a while')
      vi.advanceTimersByTime(300)
      for (const { carrier, channel } of [slow, quiet]) {
        expect(carrier.giveUpIfGone()).toBe(false)
        expect(channel.destroyed).toBe(0)
      }
    })

    it('does not wait for a goodbye that nobody takes', () => {
      const { carrier, channel } = make()
      carrier.send('one')
      vi.advanceTimersByTime(CHANNEL_GONE_MS)
      carrier.close('peer-stalled')
      expect(carrier.giveUpIfGone()).toBe(true)
      expect(channel.destroyed).toBe(1)
    })
  })

  it('is lost when the client was not heard for a whole period', () => {
    const { carrier, channel, events } = make()
    vi.advanceTimersByTime(CHANNEL_SILENCE_CHECK_MS)
    carrier.heard()
    vi.advanceTimersByTime(CHANNEL_SILENCE_CHECK_MS)
    expect(events.lost).not.toHaveBeenCalled()
    vi.advanceTimersByTime(CHANNEL_SILENCE_CHECK_MS)
    expect(events.lost).toHaveBeenCalledExactlyOnceWith('silent')
    expect(channel.destroyed).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
