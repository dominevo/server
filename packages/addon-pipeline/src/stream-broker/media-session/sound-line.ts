import {
  type AudioConfig,
  encodeAudioConfig,
  encodeMediaMessage,
  type HubMessage,
  MEDIA_KIND_MAX_BYTES,
} from '@dominevo/types'
import type { SilenceReason } from '../camera-sound/sound-frame.js'
import { LeftOutCount } from './left-out.js'
import { SOUND_UNCONFIRMED_MAX_MS } from './limits.js'
import type { SessionLog } from './line-budget.js'
import type { LinkMeter } from './link-meter.js'
import type { NextNumber, OutgoingSound } from './scheduler.js'

export interface SoundLineContext {
  readonly stream: number
  readonly deviceId: number
  readonly lane: {
    sound(item: OutgoingSound): readonly OutgoingSound[]
    dropSound(): readonly OutgoingSound[]
  }
  readonly meter: Pick<LinkMeter, 'hasArrived'>
  readonly logger: SessionLog
  readonly say: (message: HubMessage) => void
}

/** One AAC frame, whatever it is the sound of. */
export interface LineFrame {
  readonly data: Uint8Array
  readonly config: AudioConfig
  /** When its first sample was heard, on the clock of its source. */
  readonly atMs: number
  readonly durationMs: number
}

/** Where a frame stands in its stream. */
export interface SoundPlace {
  readonly run: number
  readonly timeMs: number
}

export interface SoundLeaving {
  /** Asked when it leaves: another run may have begun while it waited. `null`: it has no place. */
  readonly place: () => SoundPlace | null
  /** Live: what a line that stands still does not take is thrown away, not kept. */
  readonly isLive: boolean
  /** It left, or was left out. */
  readonly left: () => void
}

/** What the page was told last. */
type Said = { readonly on: true } | { readonly on: false; readonly reason: SilenceReason }

/** The frame that left last. */
interface Last extends SoundPlace {
  readonly atMs: number
  readonly durationMs: number
}

const SAME_MS = 1

/**
 * Why a frame was thrown away: too much of the sound is not confirmed, it has no place in a run, its
 * time would step back, it waited too long for the connection, or its stream gave it up.
 */
export type Shed = 'not-confirmed' | 'no-place' | 'stepped-back' | 'waited-too-long' | 'given-up'

/**
 * The sound of ONE stream, whatever it shows (planning#1368): whether the page wants it, what the page
 * was told, the config it has, and the time, which only grows. Live pictures and a recording hand their
 * frames to the same line, one after the other, so that what was asked for on one holds on the other.
 */
export class SoundLine {
  /** For the line at the end: it says nothing of sound that nobody asked for. */
  private everWanted: boolean
  private said: Said | null = null
  /** `null`: the page gets it before the next frame, in every run and after every `on`. */
  private config: { readonly of: AudioConfig; readonly run: number } | null = null
  private epoch = 0
  private last: Last | null = null
  /** Sent since the start of the run was over, and not known to have arrived. */
  private onItsWay: readonly { readonly position: number; readonly durationMs: number }[] = []
  private sent = 0
  private readonly shed = new LeftOutCount()
  private unusable = 0
  /** What did not even come to the line. */
  readonly leftOut = new LeftOutCount()

  constructor(
    private readonly context: SoundLineContext,
    private isWanted: boolean,
  ) {
    this.everWanted = isWanted
  }

  get wanted(): boolean {
    return this.isWanted
  }

  /** @returns whether that is a change. */
  set(on: boolean): boolean {
    this.config = null
    if (on === this.isWanted) return false
    this.isWanted = on
    this.everWanted ||= on
    if (!on) {
      this.context.lane.dropSound()
      this.tell({ on: false, reason: 'not-asked' })
    }
    return true
  }

  silent(reason: SilenceReason): void {
    if (this.isWanted) this.tell({ on: false, reason })
  }

  /** The wire takes no such frame, and one of them must not end the stream. */
  takes({ data: { byteLength } }: Pick<LineFrame, 'data'>): boolean {
    if (byteLength > 0 && byteLength <= MEDIA_KIND_MAX_BYTES['audio-frame']) return true
    this.unusable += 1
    if (this.unusable === 1) {
      const { stream, deviceId, logger } = this.context
      logger.warn('media stream sound: a frame cannot be sent and is left out', {
        tags: { deviceId },
        meta: { stream, bytes: byteLength },
      })
    }
    return false
  }

  /** @returns `false`: it is left out, and `left` is not called. */
  send(frame: LineFrame, { place, isLive, left }: SoundLeaving): boolean {
    if (isLive && this.isStuck) {
      this.shed.add('not-confirmed')
      return false
    }
    let lost: Shed | null = 'no-place'
    const gone = this.context.lane.sound({
      bytes: frame.data.byteLength,
      durationMs: frame.durationMs,
      encode: (next) => {
        const made = this.encode(frame, place(), next)
        if (typeof made === 'string') {
          lost = made
          return []
        }
        lost = null
        return made
      },
      sent: (position) => {
        if (lost === null) this.sent += 1
        else this.shed.add(lost)
        if (isLive && lost === null) {
          this.onItsWay = [...this.onItsWay, { position, durationMs: frame.durationMs }]
        }
        left()
      },
    })
    this.shed.add('waited-too-long', gone.length)
    return true
  }

  /** The first frame of sound is there. */
  sounds(): void {
    this.tell({ on: true })
  }

  /** For the line of the stream when it ends. */
  facts(): Readonly<Record<string, unknown>> {
    if (!this.everWanted) return {}
    const silence = this.said?.on === false ? this.said.reason : null
    const { sent, unusable, leftOut } = this
    const shedBy = this.shed.facts
    const shed = Object.values(shedBy).reduce((sum, frames) => sum + frames, 0)
    return { sound: { sent, shed, shedBy, unusable, silence, leftOut: leftOut.facts } }
  }

  /** Frames that were given up before they came to the line. */
  gaveUp(frames: number): void {
    this.shed.add('given-up', frames)
  }

  /** So much is on its way, and not known to have arrived, that a live frame is not added to it. */
  get isStuck(): boolean {
    this.onItsWay = this.onItsWay.filter(({ position }) => !this.context.meter.hasArrived(position))
    const ms = this.onItsWay.reduce((sum, { durationMs }) => sum + durationMs, 0)
    return ms > SOUND_UNCONFIRMED_MAX_MS
  }

  /**
   * Nothing, for a frame that would step back: the times of a stream only grow, so a clock that was
   * ahead costs what it was ahead. Only at the start of a run may a frame begin before the one of the
   * run before it is over.
   */
  private encode(
    frame: LineFrame,
    place: SoundPlace | null,
    next: NextNumber,
  ): readonly Uint8Array[] | 'no-place' | 'stepped-back' {
    if (place === null) return 'no-place'
    const { last } = this
    const { stream } = this.context
    const { run } = place
    const timeMs = Math.max(0, place.timeMs)
    const isSameRun = last?.run === run
    if (last !== null) {
      const from = isSameRun ? last.timeMs + last.durationMs - SAME_MS : last.timeMs + SAME_MS
      if (timeMs < from) return 'stepped-back'
    }
    const goesOn =
      last === null ||
      (isSameRun &&
        Math.abs(last.atMs + last.durationMs - frame.atMs) <= SAME_MS &&
        Math.abs(last.timeMs + last.durationMs - timeMs) <= SAME_MS)
    this.last = { atMs: frame.atMs, durationMs: frame.durationMs, timeMs, run }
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
    of: AudioConfig,
    at: SoundPlace & { readonly stream: number },
    next: NextNumber,
  ): readonly Uint8Array[] {
    if (this.config?.run === at.run && isSame(this.config.of, of)) return []
    this.config = { of, run: at.run }
    this.epoch += 1
    const header = { ...at, kind: 'audio-config', seq: next(), epoch: this.epoch } as const
    return [encodeMediaMessage(header, encodeAudioConfig(of))]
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
