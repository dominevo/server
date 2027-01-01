/**
 * One connection to the hub and the streams on it. It speaks the protocol and decides nothing:
 * when to connect is the link's, what to do with a stream is the view's.
 */
import {
  decodeHubMessage,
  encodeMediaMessage,
  encodeMediaText,
  HUB_TO_PAGE_KINDS,
  type HubMessage,
  MEDIA_CLOSE_CODES,
  type MediaByeReason,
  type MediaFeature,
  mediaByeReasonOf,
  type MediaHeader,
  type MediaLimits,
  MediaReassembler,
  type PageMessage,
} from '@dominevo/types/media-protocol'
import { AckPace } from './ack-pace'
import type { CarrierKind, DialCarrier, MediaCarrier } from './carrier'

type OnStream<M> = M extends { readonly stream: number } ? M : never
export type StreamMessage = OnStream<HubMessage>
type WithoutStream<M> = M extends unknown ? Omit<M, 'stream'> : never
/** A command as its sender writes it: the stream fills in its own number. */
export type StreamCommand = WithoutStream<Exclude<OnStream<PageMessage>, { t: 'close' | 'ack' }>>

/** `link`: it broke without a word. */
export type ConnectionEnd = MediaByeReason | 'link'

export interface StreamEvents {
  message(message: StreamMessage): void
  /** A whole binary message of any kind. The payload is a view: it is copied by who keeps it. */
  media(header: MediaHeader, payload: Uint8Array): void
  /** The connection ended under the stream. Nothing follows. */
  lost(end: ConnectionEnd): void
}

export interface MediaStreamHandle {
  readonly id: number
  /** What the carrier has not put on the network yet. */
  readonly waitingBytes: number
  send(command: StreamCommand): void
  /** @param timeMs since `talk.start`. @returns its number. `null`: the stream is over. */
  voice(timeMs: number, payload: Uint8Array): number | null
  /** Nothing of this stream is delivered after it. */
  close(): void
}

export interface StreamOptions {
  readonly events: StreamEvents
  /** Picture time that waits in the page, for the confirmations. */
  readonly bufferMs: () => number
}

export interface ConnectionEvents {
  ready(limits: MediaLimits): void
  ended(end: ConnectionEnd): void
}

interface OpenStream extends StreamOptions {
  readonly pace: AckPace
}

export const PING_EVERY_MS = 25_000
/** Nothing at all from the hub for so long after a ping: the line is dead, whatever the socket says. */
export const PONG_MAX_MS = 5_000
const MAX_STREAM_ID = 0xffff

interface Ping {
  readonly askedAt: number
  readonly onPong: (() => void) | undefined
}

export class MediaConnection {
  readonly carrierKind: CarrierKind
  readonly since: number
  /** When anything last came from the hub. */
  heardAt: number
  /** When the page last sent voice on it. `null`: it never did. */
  voicedAt: number | null = null
  private readonly carrier: MediaCarrier
  private readonly reader = new MediaReassembler({ accept: HUB_TO_PAGE_KINDS })
  private readonly streams = new Map<number, OpenStream>()
  private readonly pings: ReturnType<typeof setInterval>
  private readonly pinged = new Map<number, Ping>()
  private readonly endTold = new Set<() => void>()
  private pongTimer: ReturnType<typeof setTimeout> | null = null
  private isLeaving = false
  private limitsNow: MediaLimits | null = null
  private featuresNow: readonly MediaFeature[] = []
  private roundTripNow: number | null = null
  private lastStream = 0
  private lastPing = 0
  private saidBye: MediaByeReason | null = null
  private end: ConnectionEnd | null = null

  constructor(
    dial: DialCarrier,
    private readonly events: ConnectionEvents,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.since = now()
    this.heardAt = this.since
    this.carrier = dial({
      message: (data) => this.take(data),
      closed: (code) => this.finish(this.saidBye ?? reasonOf(code)),
    })
    this.carrierKind = this.carrier.kind
    // The hub ends a connection that does not introduce itself.
    this.say({ t: 'hello', caps: [] })
    this.pings = setInterval(() => this.checkLine(), PING_EVERY_MS)
  }

  /** `null` until the hub said them. */
  get limits(): MediaLimits | null {
    return this.limitsNow
  }

  /** What this hub serves beside the first version. Empty until it said so, and for an older hub. */
  get features(): readonly MediaFeature[] {
    return this.featuresNow
  }

  /** Of the last ping that was answered. `null`: none was yet. */
  get roundTripMs(): number | null {
    return this.roundTripNow
  }

  get isOpen(): boolean {
    return this.end === null
  }

  get openStreams(): number {
    return this.streams.size
  }

  get hasRoom(): boolean {
    return this.limitsNow !== null && this.streams.size < this.limitsNow.streams
  }

  /** `null` when no stream may be opened here any more: at the limit, or without numbers left. */
  stream(options: StreamOptions): MediaStreamHandle | null {
    if (!this.isOpen || !this.hasRoom || this.lastStream >= MAX_STREAM_ID) return null
    this.lastStream += 1
    const id = this.lastStream
    const { carrier } = this
    let nextVoice = 0
    this.streams.set(id, { ...options, pace: new AckPace() })
    return {
      id,
      send: (command) => {
        if (this.streams.has(id)) this.say({ ...command, stream: id })
      },
      get waitingBytes() {
        return carrier.waitingBytes
      },
      voice: (timeMs, payload) => {
        if (!this.isOpen || !this.streams.has(id)) return null
        const seq = nextVoice
        nextVoice += 1
        const header = { kind: 'voice', seq, timeMs, epoch: 0, run: 0, stream: id } as const
        carrier.send(new Uint8Array(encodeMediaMessage(header, payload)))
        this.voicedAt = this.now()
        return seq
      },
      close: () => {
        if (!this.streams.delete(id)) return
        this.reader.forget(id)
        this.say({ t: 'close', stream: id })
        if (this.isLeaving) this.closeUnused()
      },
    }
  }

  /** Answers whether the hub is still there. */
  ping(onPong?: () => void): void {
    this.lastPing += 1
    this.pinged.set(this.lastPing, { askedAt: this.now(), onPong })
    this.say({ t: 'ping', id: this.lastPing })
  }

  /** For who has no stream here. @returns stops telling. */
  onEnd(told: () => void): () => void {
    this.endTold.add(told)
    return () => void this.endTold.delete(told)
  }

  /** Another connection took its place: it ends with its last stream. */
  leave(): void {
    this.isLeaving = true
    this.closeUnused()
  }

  close(reason: 'normal' | 'protocol-error' = 'normal'): void {
    if (!this.isOpen) return
    this.say({ t: 'bye', reason })
    this.carrier.close(MEDIA_CLOSE_CODES[reason])
    this.finish(reason)
  }

  /** In a moment: a stream may be closed to be opened again at once. */
  private closeUnused(): void {
    queueMicrotask(() => {
      if (this.streams.size === 0) this.close()
    })
  }

  private checkLine(): void {
    const askedAt = this.now()
    this.ping()
    if (this.pongTimer !== null) clearTimeout(this.pongTimer)
    this.pongTimer = setTimeout(() => {
      if (this.heardAt >= askedAt) return
      // The page was asleep, and what the hub said meanwhile was not read yet.
      if (this.now() - askedAt > 2 * PONG_MAX_MS) return this.checkLine()
      this.carrier.close(MEDIA_CLOSE_CODES.normal)
      this.finish('link')
    }, PONG_MAX_MS)
  }

  private say(message: PageMessage): void {
    if (this.isOpen) this.carrier.send(encodeMediaText(message))
  }

  private take(data: string | Uint8Array): void {
    if (!this.isOpen) return
    this.heardAt = this.now()
    if (typeof data === 'string') this.takeText(data)
    else this.takeBinary(data)
  }

  private takeText(text: string): void {
    const read = decodeHubMessage(text)
    // What a later hub says and this page does not know is skipped, like a message it cannot read.
    if (!read.ok) return
    const message = read.value
    if (message.t === 'welcome') {
      if (this.limitsNow !== null) return
      this.limitsNow = message.limits
      this.featuresNow = message.features ?? []
      this.events.ready(message.limits)
      // How far the hub is, before anybody has to judge its silence.
      this.ping()
    } else if (message.t === 'pong') {
      this.takePong(message.id)
    } else if (message.t === 'bye') {
      this.saidBye = message.reason
      this.carrier.close(MEDIA_CLOSE_CODES.normal)
      this.finish(message.reason)
    } else this.streams.get(message.stream)?.events.message(message)
  }

  private takePong(id: number): void {
    const ping = this.pinged.get(id)
    if (ping === undefined) return
    this.pinged.delete(id)
    this.roundTripNow = this.now() - ping.askedAt
    ping.onPong?.()
  }

  private takeBinary(data: Uint8Array): void {
    const outcome = this.reader.take(data)
    if (outcome.status === 'refused') {
      if (outcome.reason === 'overrun' || outcome.reason === 'unreadable') {
        this.close('protocol-error')
      }
      return
    }
    if (outcome.status !== 'complete') return
    const { header, payload } = outcome.message
    const stream = this.streams.get(header.stream)
    if (stream === undefined) return
    stream.events.media(header, payload)
    // The handler may have closed the stream, and a closed one confirms nothing.
    if (header.kind !== 'video-unit' || !this.streams.has(header.stream)) return
    if (!stream.pace.isDue(this.now(), payload.byteLength)) return
    const bufferMs = Math.max(0, Math.round(stream.bufferMs()))
    this.say({ t: 'ack', stream: header.stream, seq: header.seq, bufferMs })
  }

  private finish(end: ConnectionEnd): void {
    if (this.end !== null) return
    this.end = end
    clearInterval(this.pings)
    if (this.pongTimer !== null) clearTimeout(this.pongTimer)
    const streams = [...this.streams.values()]
    this.streams.clear()
    this.pinged.clear()
    this.events.ended(end)
    for (const stream of streams) stream.events.lost(end)
    for (const told of [...this.endTold]) told()
    this.endTold.clear()
  }
}

function reasonOf(code: number | null): ConnectionEnd {
  const reason = code === null ? null : mediaByeReasonOf(code)
  // A plain close of the other side without a word is a lost link to the page.
  return reason === null || reason === 'normal' ? 'link' : reason
}
