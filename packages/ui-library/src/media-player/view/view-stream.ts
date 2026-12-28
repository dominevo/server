/**
 * One stream of a view, from the `open` to its last picture. It asks the decoder when the hub does
 * not know its answer, and tells its owner once how the opening ended.
 */
import {
  type HubMessage,
  type MediaHeader,
  type MediaQuality,
  type MediaRefusalWord,
  decodeVideoConfig,
} from '@dominevo/types/media-protocol'
import type {
  ConnectionEnd,
  MediaConnection,
  MediaStreamHandle,
  StreamMessage,
} from '../connection'
import type { DecoderAnswers, LiveSink, PictureFeed } from '../sink'

export const PICTURE_MAX_MS = 5_000
/** From the moment the hub said why it takes long; the hub gives up first. */
export const WAITING_MAX_MS = 32_000
/** The hub names one string at a time. */
const CODEC_QUESTIONS_MAX = 8

export type ServedPicture = Pick<
  Extract<HubMessage, { t: 'opened' }>,
  'served' | 'codecPath' | 'reduced'
>
export type OpenedPicture = ServedPicture & Pick<Extract<HubMessage, { t: 'opened' }>, 'profiles'>
export type AttachCost = Omit<Extract<HubMessage, { t: 'attach' }>, 't' | 'stream'>
export type WaitingFor = 'waking' | 'converting'

export interface Refusal {
  readonly reason: MediaRefusalWord
  readonly fallback: boolean
  readonly retryAfterS: number | null
}

/** How a stream ended that its owner did not close. */
export type StreamFailure =
  | { readonly kind: 'refused'; readonly refusal: Refusal }
  | { readonly kind: 'ended'; readonly reason: string; readonly fallback: boolean }
  | { readonly kind: 'late'; readonly detail: string }
  | { readonly kind: 'lost'; readonly end: ConnectionEnd }

export interface ViewStreamEvents {
  waiting(what: WaitingFor): void
  /** At the start, and each time the picture served changes. */
  served(picture: OpenedPicture): void
  shown(): void
  attached(cost: AttachCost): void
  failed(failure: StreamFailure): void
}

export interface ViewStreamInput {
  readonly connection: MediaConnection
  readonly sink: LiveSink
  readonly answers: DecoderAnswers
  readonly camera: number
  readonly profile: Exclude<MediaQuality, 'auto'>
  /** `play`: a person asked for it, a sleeping camera may be woken. */
  readonly intent: 'play' | 'glance'
  readonly events: ViewStreamEvents
  readonly now: () => number
}

interface Run {
  readonly number: number
  readonly atMs: number
  readonly rate: number
  readonly ptsBase: number
}

export class ViewStream {
  readonly profile: Exclude<MediaQuality, 'auto'>
  readonly feed: PictureFeed
  readonly connection: MediaConnection
  /** The first whole picture, by the clock of the view. */
  firstPictureAt: number | null = null
  openedAt: number | null = null
  codec: string | null = null
  picture: OpenedPicture | null = null
  /** What the hub said the picture waits for, as long as it does. */
  waitingFor: WaitingFor | null = null
  isShown = false
  private handle: MediaStreamHandle | null = null
  private run: Run | null = null
  private questions = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private isOver = false

  constructor(private readonly input: ViewStreamInput) {
    this.profile = input.profile
    this.connection = input.connection
    this.feed = input.sink.feed()
  }

  open(): void {
    const { connection, sink, answers, camera, profile, intent } = this.input
    this.handle = connection.stream({
      bufferMs: () => sink.bufferMs,
      events: {
        message: (message) => this.told(message),
        media: (header, payload) => this.media(header, payload),
        lost: (end) => this.fail({ kind: 'lost', end }),
      },
    })
    if (this.handle === null) {
      return this.fail({
        kind: 'refused',
        refusal: { reason: 'other', fallback: true, retryAfterS: null },
      })
    }
    this.wait(PICTURE_MAX_MS, 'no answer')
    const start = { kind: 'live', intent } as const
    const { accept } = answers
    this.handle.send({ t: 'open', camera, start, profile, accept, audio: false, talk: false })
  }

  /** The picture is on the screen. */
  nowShown(): void {
    this.isShown = true
    this.waitingFor = null
    this.stopWaiting()
    if (!this.isOver) this.input.events.shown()
  }

  close(): void {
    this.isOver = true
    this.stopWaiting()
    this.handle?.close()
    this.feed.close()
  }

  private told(message: StreamMessage): void {
    const { events, now } = this.input
    switch (message.t) {
      case 'opened': {
        this.openedAt = now()
        this.wait(PICTURE_MAX_MS, 'no picture')
        this.serves(message)
        return
      }
      case 'profile':
        return this.serves({ ...message, profiles: this.picture?.profiles ?? [] })
      case 'state': {
        if (message.state !== 'waking' && message.state !== 'converting') {
          if (message.state === 'live') this.waitingFor = null
          return
        }
        this.waitingFor = message.state
        if (!this.isShown) this.wait(WAITING_MAX_MS, message.state)
        return events.waiting(message.state)
      }
      case 'run': {
        if (this.run !== null) this.feed.restarts()
        const { run: number, atMs, rate, ptsBase } = message
        this.run = { number, atMs, rate, ptsBase }
        return
      }
      case 'attach':
        return events.attached(message)
      case 'refused':
        return this.refused(message)
      case 'ended':
        return this.fail({ kind: 'ended', reason: message.reason, fallback: message.fallback })
      default:
    }
  }

  private serves({ profiles, served, codecPath, reduced }: OpenedPicture): void {
    this.picture = { profiles, served, codecPath, reduced }
    this.input.events.served(this.picture)
  }

  private refused({ command, reason, fallback, codec, retryAfterS }: RefusedMessage): void {
    // Only the opening is asked for here.
    if (command !== 'open') return
    if (reason === 'codec-unasked' && codec !== undefined && this.questions < CODEC_QUESTIONS_MAX) {
      this.questions += 1
      this.input.answers.ask(codec)
      this.handle?.close()
      return this.open()
    }
    // The other transport is not bound by what this connection has room for, nor by a decoder that
    // broke here.
    const canElsewhere =
      reason === 'busy' || (reason === 'codec-unsupported' && this.input.answers.broke(codec))
    this.fail({
      kind: 'refused',
      refusal: {
        reason,
        fallback: fallback || canElsewhere,
        retryAfterS: retryAfterS ?? null,
      },
    })
  }

  private media(header: MediaHeader, payload: Uint8Array): void {
    if (this.isOver || (this.run !== null && header.run !== this.run.number)) return
    if (header.kind === 'video-config') {
      const config = decodeVideoConfig(payload)
      if (!config.ok) return
      const { value } = config
      this.codec = value.codecString
      // It outlives the message it came in.
      const parameterSets = value.parameterSets.map((set) => set.slice())
      this.feed.config({ ...value, parameterSets })
    }
    if (header.kind !== 'video-unit') return
    this.firstPictureAt ??= this.input.now()
    const { timeMs, flags } = header
    const { keyframe, burst } = flags
    this.feed.picture({ timeMs, keyframe, burst, capturedAtMs: this.momentOf(timeMs), payload })
  }

  private momentOf(timeMs: number): number | null {
    return this.run === null ? null : this.run.atMs + (timeMs - this.run.ptsBase) * this.run.rate
  }

  private wait(ms: number, detail: string): void {
    this.stopWaiting()
    this.timer = setTimeout(() => this.fail({ kind: 'late', detail }), ms)
  }

  private stopWaiting(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private fail(failure: StreamFailure): void {
    if (this.isOver) return
    this.close()
    this.input.events.failed(failure)
  }
}

type RefusedMessage = Extract<HubMessage, { t: 'refused' }>
