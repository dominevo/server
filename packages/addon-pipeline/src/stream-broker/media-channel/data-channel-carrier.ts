import type { MediaByeReason } from '@dominevo/types'
import type { MediaCarrier, MediaCarrierEvents } from '../media-session/index.js'
import {
  CHANNEL_BUFFER_MAX_BYTES,
  CHANNEL_CLOSE_GRACE_MS,
  CHANNEL_GONE_MS,
  CHANNEL_SILENCE_CHECK_MS,
} from './limits.js'
import type { ChannelEvents, ReliableChannel } from './reliable-channel.js'

interface SentMessage {
  /** Its last packet. */
  readonly packet: number
  /** Bytes of everything sent up to and with it. */
  readonly total: number
  readonly sentAt: number
}

/**
 * A data channel as the carrier of one media session (D1283).
 *
 * What the client has is what its software acknowledged, packet by packet. The channel's own
 * `bufferedAmount` says less: it falls when a message goes to the wire. So the bound of this process
 * is on what was not acknowledged, which holds everything `bufferedAmount` counts.
 *
 * There is no close code: the `bye` before the end is the only word about why.
 */
export class DataChannelCarrier implements MediaCarrier, ChannelEvents {
  readonly kind = 'data-channel'
  private readonly onTheWay: SentMessage[] = []
  private sent = 0
  private confirmed = 0
  private isHeard = true
  private heardAt = performance.now()
  private over = false
  /** The goodbye is sent: the channel ends when the client has it. */
  private ending = false
  private readonly silenceCheck: ReturnType<typeof setInterval>

  constructor(
    private readonly channel: ReliableChannel,
    private readonly events: MediaCarrierEvents,
  ) {
    this.silenceCheck = setInterval(() => {
      if (!this.isHeard) return this.cut('silent')
      this.isHeard = false
    }, CHANNEL_SILENCE_CHECK_MS)
    this.silenceCheck.unref()
  }

  send(message: string | Uint8Array): void {
    const bytes = typeof message === 'string' ? Buffer.byteLength(message) : message.byteLength
    if (this.sent - this.confirmed + bytes > CHANNEL_BUFFER_MAX_BYTES) {
      throw new Error('the client does not take what was sent')
    }
    const packet = this.channel.send(message)
    this.sent += bytes
    this.onTheWay.push({ packet, total: this.sent, sentAt: performance.now() })
  }

  close(reason: MediaByeReason | null): void {
    if (this.over) return
    this.over = true
    clearInterval(this.silenceCheck)
    if (reason === null) return this.channel.destroy()
    this.ending = true
    setTimeout(() => this.channel.destroy(), CHANNEL_CLOSE_GRACE_MS).unref()
    this.endWhenTaken()
  }

  giveUpIfGone(): boolean {
    const since = performance.now() - CHANNEL_GONE_MS
    const [oldest] = this.onTheWay
    if (oldest === undefined || oldest.sentAt > since || this.heardAt > since) return false
    this.cut('gone, and its place is needed')
    return true
  }

  facts(): Readonly<Record<string, unknown>> | null {
    const sender = this.channel.sender()
    return sender === null ? null : { ...sender }
  }

  arrived(): void {
    let total = this.confirmed
    while (this.onTheWay[0] !== undefined && this.channel.has(this.onTheWay[0].packet)) {
      total = this.onTheWay.shift()?.total ?? total
    }
    if (total === this.confirmed) return
    this.confirmed = total
    if (!this.over) this.events.confirmed(total)
    this.endWhenTaken()
  }

  heard(): void {
    this.isHeard = true
    this.heardAt = performance.now()
  }

  text(message: string): void {
    if (!this.over) this.events.text(message)
  }

  binary(message: Buffer): void {
    if (!this.over) this.events.binary(message)
  }

  lost(detail: string): void {
    clearInterval(this.silenceCheck)
    if (this.over) return
    this.over = true
    this.events.lost(detail)
  }

  private endWhenTaken(): void {
    if (this.ending && this.onTheWay.length === 0) this.channel.end()
  }

  private cut(detail: string): void {
    this.lost(detail)
    this.channel.destroy()
  }
}
