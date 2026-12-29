import {
  type AudioConfig,
  encodeAudioConfig,
  encodeMediaMessage,
  type HubMessage,
  MEDIA_KIND_MAX_BYTES,
} from '@dominevo/types'
import type { SilenceReason, SoundFrame, SoundListening } from '../camera-sound/sound-frame.js'
import { SOUND_UNCONFIRMED_MAX_MS } from './limits.js'
import type { SessionLog } from './line-budget.js'
import type { LinkMeter } from './link-meter.js'
import type { LiveSound } from './live-source.js'
import type { PictureClock } from './picture-clock.js'
import type { NextNumber, OutgoingSound } from './scheduler.js'
import type { SessionClock } from './session-clock.js'

export interface StreamSoundContext {
  readonly stream: number
  readonly deviceId: number
  readonly lane: {
    sound(item: OutgoingSound): readonly OutgoingSound[]
    dropSound(): readonly OutgoingSound[]
  }
  readonly meter: Pick<LinkMeter, 'hasArrived'>
  readonly clock: SessionClock
  readonly pictures: PictureClock
  readonly logger: SessionLog
  readonly say: (message: HubMessage) => void
  readonly sound: LiveSound
}

/** What the page was told last. */
type Said = { readonly on: true } | { readonly on: false; readonly reason: SilenceReason }

/** More than the pictures of a start ever hold. */
const WAITING_MAX_MS = 10_000
const SAME_MS = 1

/**
 * The sound of one live stream (planning#1368). It is on the clock and in the run of the pictures,
 * and otherwise has nothing to do with them: neither a drop nor other pictures touch it.
 *
 * Sound that is asked for with the stream begins at its first picture, as far back as there is some,
 * and leaves once that picture did. Sound that is asked for later begins at that moment.
 */
export class StreamSound {
  /** For the line at the end: it says nothing of sound that nobody asked for. */
  private everWanted: boolean
  private listening: SoundListening | null = null
  private run = 0
  /** Heard before this, it is not sent. */
  private from = -Infinity
  private pictureLeft = false
  private caughtUp = false
  /** What waits for the first picture, and then leaves one after the other: at once it would be shed. */
  private waiting: readonly SoundFrame[] = []
  private isLeaving = false
  private said: Said | null = null
  /** `null`: the page gets it before the next frame, at every start, `on` and run. */
  private config: AudioConfig | null = null
  private epoch = 0
  /** Where the next frame begins when nothing is missing. */
  private next: {
    readonly heardAtMs: number
    readonly timeMs: number
    readonly run: number
  } | null = null
  /** Sent since the start of the run was over, and not known to have arrived. */
  private onItsWay: readonly { readonly position: number; readonly durationMs: number }[] = []
  private sent = 0
  private shed = 0
  private unusable = 0
  private closed = false

  constructor(
    private readonly context: StreamSoundContext,
    private wanted: boolean,
  ) {
    this.everWanted = wanted
  }

  /** @param firstTimeMs of the first picture of the run. */
  begin(run: number, firstTimeMs: number): void {
    if (run !== this.run) this.config = null
    this.run = run
    if (this.pictureLeft || !this.wanted) return
    this.from = Math.max(this.from, this.context.pictures.momentOf(firstTimeMs))
    if (this.listening === null) this.listen()
    else this.waiting = this.waiting.filter(({ heardAtMs }) => heardAtMs >= this.from)
  }

  /** A picture of the stream left. */
  pictureSent(): void {
    if (this.pictureLeft) return
    this.pictureLeft = true
    this.goOn()
  }

  /** The start of the run is over: what still waits is as late as any other sound. */
  startIsOver(): void {
    this.caughtUp = true
    this.goOn()
  }

  set(on: boolean): void {
    if (this.closed) return
    this.config = null
    if (on === this.wanted) return
    this.wanted = on
    if (!on) {
      this.listening?.close()
      this.listening = null
      this.waiting = []
      this.context.lane.dropSound()
      this.isLeaving = false
      return this.tell({ on: false, reason: 'not-asked' })
    }
    this.everWanted = true
    this.from = this.context.clock.now()
    // Else its first run does it.
    if (this.run > 0) this.listen()
  }

  close(): Readonly<Record<string, unknown>> {
    this.closed = true
    this.listening?.close()
    this.context.sound.release()
    if (!this.everWanted) return {}
    const ended = this.said?.on === false ? this.said.reason : null
    return { sound: { sent: this.sent, shed: this.shed, unusable: this.unusable, silence: ended } }
  }

  private listen(): void {
    const isWanted = (): boolean => this.wanted && !this.closed
    const listening = this.context.sound.listen({
      onFrame: (frame) => {
        if (isWanted()) this.take(frame)
      },
      onSilence: (reason) => {
        if (isWanted()) this.tell({ on: false, reason })
      },
    })
    this.listening = listening
    for (const frame of listening.held()) this.take(frame)
  }

  private take(frame: SoundFrame): void {
    if (frame.heardAtMs < this.from) return
    // The wire takes no such frame, and one of them must not end the stream.
    const { byteLength } = frame.data
    if (byteLength === 0 || byteLength > MEDIA_KIND_MAX_BYTES['audio-frame'])
      return this.leftOut(byteLength)
    const from = frame.heardAtMs - WAITING_MAX_MS
    this.waiting = [...this.waiting.filter(({ heardAtMs }) => heardAtMs >= from), frame]
    this.goOn()
  }

  private leftOut(bytes: number): void {
    this.unusable += 1
    if (this.unusable > 1) return
    const { stream, deviceId, logger } = this.context
    logger.warn('media stream sound: a frame cannot be sent and is left out', {
      tags: { deviceId },
      meta: { stream, bytes },
    })
  }

  private goOn(): void {
    if (!this.pictureLeft || this.closed) return
    while (this.waiting.length > 0 && (this.caughtUp || !this.isLeaving)) {
      const [frame, ...rest] = this.waiting
      this.waiting = rest
      if (frame !== undefined) this.send(frame)
    }
  }

  private send(frame: SoundFrame): void {
    this.tell({ on: true })
    // The carrier may break at any message, and then this stream is closed by now.
    if (this.closed) return
    const { caughtUp } = this
    let left = false
    if (this.isLineStuck()) {
      this.shed += 1
      return
    }
    this.isLeaving = true
    const gone = this.context.lane.sound({
      bytes: frame.data.byteLength,
      durationMs: frame.durationMs,
      encode: (next) => {
        const messages = this.encode(frame, next)
        left = messages.length > 0
        return messages
      },
      sent: (position) => {
        if (left) this.sent += 1
        else this.shed += 1
        if (caughtUp && left) {
          this.onItsWay = [...this.onItsWay, { position, durationMs: frame.durationMs }]
        }
        this.isLeaving = false
        this.goOn()
      },
    })
    this.shed += gone.length
  }

  private isLineStuck(): boolean {
    this.onItsWay = this.onItsWay.filter(({ position }) => !this.context.meter.hasArrived(position))
    const ms = this.onItsWay.reduce((sum, { durationMs }) => sum + durationMs, 0)
    return ms > SOUND_UNCONFIRMED_MAX_MS
  }

  /**
   * Placed when it leaves: another run may have begun while it waited. Nothing, for a frame that
   * would step back: the times of a run only grow, so a clock that was ahead costs what it was ahead.
   */
  private encode(frame: SoundFrame, next: NextNumber): readonly Uint8Array[] {
    const { run, context } = this
    const { stream, pictures } = context
    const timeMs = Math.max(0, pictures.timeOf(frame.heardAtMs))
    const { next: expected } = this
    if (expected?.run === run && timeMs < expected.timeMs - SAME_MS) return []
    const goesOn =
      expected === null ||
      (expected.run === run &&
        Math.abs(expected.heardAtMs - frame.heardAtMs) <= SAME_MS &&
        Math.abs(expected.timeMs - timeMs) <= SAME_MS)
    this.next = {
      heardAtMs: frame.heardAtMs + frame.durationMs,
      timeMs: timeMs + frame.durationMs,
      run,
    }
    const at = { stream, timeMs: Math.round(timeMs), run } as const
    const config = this.configBefore(frame.config, at, next)
    const header = {
      ...at,
      kind: 'audio-frame',
      flags: { discontinuity: !goesOn },
      seq: next(),
      epoch: this.epoch,
    } as const
    return [...config, encodeMediaMessage(header, frame.data)]
  }

  private configBefore(
    config: AudioConfig,
    at: { readonly stream: number; readonly timeMs: number; readonly run: number },
    next: NextNumber,
  ): readonly Uint8Array[] {
    if (this.config !== null && isSame(this.config, config)) return []
    this.config = config
    this.epoch += 1
    const header = { ...at, kind: 'audio-config', seq: next(), epoch: this.epoch } as const
    return [encodeMediaMessage(header, encodeAudioConfig(config))]
  }

  private tell(now: Said): void {
    const { said } = this
    if (said?.on === now.on && (now.on || (said.on === false && said.reason === now.reason))) return
    this.said = now
    const { stream, deviceId, logger, say } = this.context
    const reason = now.on ? null : now.reason
    const tags = { deviceId }
    if (now.on) logger.info('media stream sound started', { tags, meta: { stream } })
    else if (said?.on === true) {
      logger.info('media stream sound stopped', { tags, meta: { stream, reason } })
    } else if (reason !== 'not-asked') {
      logger.info('media stream sound cannot be given', { tags, meta: { stream, reason } })
    }
    say({ t: 'audio', stream, on: now.on, reason })
  }
}

const isSame = (a: AudioConfig, b: AudioConfig): boolean =>
  a === b || Buffer.from(encodeAudioConfig(a)).equals(encodeAudioConfig(b))
