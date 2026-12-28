import type { RawData, WebSocket } from 'ws'
import { MEDIA_CLOSE_CODES, type MediaByeReason } from '@dominevo/types'
import { type MediaCarrier, type MediaCarrierEvents, PIECE_BYTES } from '../media-session/index.js'
import {
  SOCKET_BUFFER_MAX_BYTES,
  SOCKET_CLOSE_GRACE_MS,
  SOCKET_SILENCE_CHECK_MS,
} from './limits.js'

const TOTAL_BYTES = 8

function totalIn(data: Buffer): number | null {
  if (data.byteLength !== TOTAL_BYTES) return null
  return Number(data.readBigUInt64BE(0))
}

function bytesOf(data: RawData): Buffer {
  if (Array.isArray(data)) return Buffer.concat(data)
  return data instanceof ArrayBuffer ? Buffer.from(data) : data
}

const isKnown = (reason: string): reason is keyof typeof MEDIA_CLOSE_CODES =>
  Object.hasOwn(MEDIA_CLOSE_CODES, reason)

/**
 * A web socket as the carrier of one media session (D1283).
 *
 * What the client has is learned from pings: one after every piece of 16 KB and one after the last
 * byte, each carrying how much was sent before it. A client's own software answers them in order, so
 * an answer says that all of it arrived.
 *
 * The buffer of this process has a bound of its own, whatever was confirmed.
 */
export class WebSocketCarrier implements MediaCarrier {
  readonly kind = 'web-socket'
  private sent = 0
  private pingedAt = 0
  private pingQueued = false
  private heard = true
  private over = false
  private readonly silenceCheck: ReturnType<typeof setInterval>

  constructor(
    private readonly ws: WebSocket,
    private readonly events: MediaCarrierEvents,
  ) {
    ws.on('pong', (data: Buffer) => {
      this.heard = true
      const total = totalIn(data)
      if (total !== null) this.events.confirmed(total)
    })
    ws.on('ping', (data: Buffer) => {
      this.answerPing(data)
      this.events.asked?.()
    })
    ws.on('message', (data: RawData, binary: boolean) => {
      this.heard = true
      if (binary) this.events.binary(bytesOf(data))
      else this.events.text(bytesOf(data).toString('utf8'))
    })
    ws.on('error', (err: Error) => this.cut(err.message))
    ws.on('close', (code: number) => this.lost(`closed ${String(code)}`))
    this.silenceCheck = setInterval(() => this.checkSilence(), SOCKET_SILENCE_CHECK_MS)
    this.silenceCheck.unref()
  }

  send(message: string | Uint8Array): void {
    if (this.ws.readyState !== this.ws.OPEN) throw new Error('the socket is not open')
    const bytes = typeof message === 'string' ? Buffer.byteLength(message) : message.byteLength
    if (this.ws.bufferedAmount + bytes > SOCKET_BUFFER_MAX_BYTES) {
      throw new Error('the client does not take what was sent')
    }
    this.ws.send(message)
    this.sent += bytes
    if (this.sent - this.pingedAt >= PIECE_BYTES) this.ping()
    else this.pingSoon()
  }

  close(reason: MediaByeReason | null): void {
    this.over = true
    clearInterval(this.silenceCheck)
    if (reason === null) return this.ws.terminate()
    this.ws.close(isKnown(reason) ? MEDIA_CLOSE_CODES[reason] : MEDIA_CLOSE_CODES.normal, reason)
    setTimeout(() => this.ws.terminate(), SOCKET_CLOSE_GRACE_MS).unref()
  }

  private ping(): void {
    if (this.ws.readyState !== this.ws.OPEN) return
    this.pingedAt = this.sent
    const total = Buffer.alloc(TOTAL_BYTES)
    total.writeBigUInt64BE(BigInt(this.sent))
    this.ws.ping(total)
  }

  /** One ping for all that is sent in this turn, behind its last byte. */
  private pingSoon(): void {
    if (this.pingQueued) return
    this.pingQueued = true
    setImmediate(() => {
      this.pingQueued = false
      if (this.sent > this.pingedAt) this.ping()
    })
  }

  private answerPing(data: Buffer): void {
    this.heard = true
    if (this.ws.readyState !== this.ws.OPEN) return
    if (this.ws.bufferedAmount > SOCKET_BUFFER_MAX_BYTES) return this.cut('pings without reading')
    this.ws.pong(data)
  }

  private checkSilence(): void {
    if (!this.heard) return this.cut('silent')
    this.heard = false
    this.ping()
  }

  private cut(detail: string): void {
    this.lost(detail)
    this.ws.terminate()
  }

  private lost(detail: string): void {
    clearInterval(this.silenceCheck)
    if (this.over) return
    this.over = true
    this.events.lost(detail)
  }
}
