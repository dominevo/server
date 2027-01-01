/**
 * The receiving end of a test of the live protocol: it is told every message of one stream as it
 * arrives, and says what came of it. It keeps no payload and draws nothing.
 */
import type { MediaHeader } from './header.js'
import type { HubMessage } from './hub-messages.js'
import type {
  LiveLateness,
  LiveReceivingSide,
  LiveServedStep,
  LiveTimelineEvent,
} from './live-test-report.js'

/** No picture for so long is a picture that stands. */
const STANDS_MS = 500
/** A frame of sound that comes so much later than the one before it had room for another. */
const HOLE_FACTOR = 1.5
const TIMELINE_MAX = 1_024
const STEPS_MAX = 256

/** One kind of media in one run: its clock against that of who receives. */
class Arrivals {
  private first: { readonly at: number; readonly timeMs: number } | null = null
  private early = 0
  private readonly late: number[] = []
  private lastTimeMs: number | null = null
  private usualMs: number | null = null
  count = 0
  holes = 0
  missingMs = 0

  /** Another run has another clock. */
  begins(): void {
    this.first = null
    this.lastTimeMs = null
  }

  arrived(at: number, timeMs: number): void {
    this.count += 1
    this.first ??= { at, timeMs }
    const lateMs = at - this.first.at - (timeMs - this.first.timeMs)
    // Against the best so far: the first one may have been the late one.
    if (lateMs < this.early) {
      for (let index = 0; index < this.late.length; index += 1) {
        this.late[index] = (this.late[index] ?? 0) + (this.early - lateMs)
      }
      this.early = lateMs
    }
    this.late.push(lateMs - this.early)
    const stepMs = this.lastTimeMs === null ? null : timeMs - this.lastTimeMs
    this.lastTimeMs = timeMs
    if (stepMs === null || stepMs <= 0) return
    this.usualMs = this.usualMs === null ? stepMs : Math.min(this.usualMs, stepMs)
    if (stepMs <= this.usualMs * HOLE_FACTOR) return
    this.holes += 1
    this.missingMs += stepMs - this.usualMs
  }

  get lateness(): LiveLateness | null {
    if (this.late.length < 2) return null
    const sorted = this.late.toSorted((one, other) => one - other)
    const at = (part: number): number =>
      Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? 0)
    return { medianMs: at(0.5), p95Ms: at(0.95), maxMs: at(1) }
  }
}

export class ReceivingMeter {
  private openedMs: number | null = null
  private firstPictureMs: number | null = null
  private lastPictureMs: number | null = null
  private keyframes = 0
  private runs = 0
  private run: number | null = null
  private pictureBytes = 0
  private leftOut = 0
  private stoodStill = 0
  private stoodStillLongestMs = 0
  private ended: string | null = null
  private readonly pictures = new Arrivals()
  private readonly sound = new Arrivals()
  private steps: readonly LiveServedStep[] = []
  private events: readonly LiveTimelineEvent[] = []

  /** @param stream the number the `open` was given. */
  constructor(private readonly stream: number) {}

  /** @param atMs since the `open` left. */
  text(message: HubMessage, atMs: number): void {
    if (!('stream' in message) || message.stream !== this.stream) return
    switch (message.t) {
      case 'opened':
        this.openedMs ??= atMs
        return this.serves(message, atMs, 'opened')
      case 'profile':
        return this.serves(message, atMs, 'profile')
      case 'run':
        if (this.run !== message.run) this.begins(message.run)
        return this.notes(atMs, 'run', message.source)
      case 'drop':
        this.leftOut += message.pictures
        return this.notes(atMs, 'left out', `${String(message.pictures)} pictures`)
      case 'state':
        return this.notes(atMs, 'state', message.state)
      case 'audio':
        return this.notes(atMs, message.on ? 'sound on' : 'sound off', message.reason)
      case 'refused':
        if (message.command !== 'open') return this.notes(atMs, 'refused', message.reason)
        this.ended = message.reason
        return this.notes(atMs, 'open refused', message.reason)
      case 'ended':
        this.ended = message.reason
        return this.notes(atMs, 'ended', message.reason)
      default:
    }
  }

  /** A whole message of the stream. @param bytes of its payload. */
  media(header: MediaHeader, bytes: number, atMs: number): void {
    if (header.stream !== this.stream) return
    if (this.run !== header.run) this.begins(header.run)
    if (header.kind === 'audio-frame') return this.sound.arrived(atMs, header.timeMs)
    if (header.kind !== 'video-unit') return
    this.firstPictureMs ??= atMs
    this.stands(atMs)
    this.lastPictureMs = atMs
    this.pictureBytes += bytes
    if (header.flags.keyframe) this.keyframes += 1
    this.pictures.arrived(atMs, header.timeMs)
  }

  /** @param atMs now: a picture that stands at the end counts. */
  report(atMs: number): LiveReceivingSide {
    const { firstPictureMs, lastPictureMs } = this
    const still = this.standing(atMs)
    const overMs =
      firstPictureMs === null || lastPictureMs === null ? 0 : lastPictureMs - firstPictureMs
    return {
      openedMs: this.openedMs,
      firstPictureMs,
      pictures: this.pictures.count,
      keyframes: this.keyframes,
      runs: this.runs,
      pictureKbps: overMs > 0 ? Math.round((this.pictureBytes * 8) / overMs) : null,
      leftOut: this.leftOut,
      stoodStill: this.stoodStill + (still > 0 ? 1 : 0),
      stoodStillLongestMs: Math.round(Math.max(this.stoodStillLongestMs, still)),
      pictureLateness: this.pictures.lateness,
      soundFrames: this.sound.count,
      soundHoles: this.sound.holes,
      soundMissingMs: Math.round(this.sound.missingMs),
      soundLateness: this.sound.lateness,
      steps: [...this.steps],
      ended: this.ended,
    }
  }

  /** What was told, in order. */
  get timeline(): readonly LiveTimelineEvent[] {
    return this.events
  }

  private begins(run: number): void {
    this.run = run
    this.runs += 1
    this.pictures.begins()
    this.sound.begins()
  }

  private serves(
    message: Extract<HubMessage, { t: 'opened' | 'profile' }>,
    atMs: number,
    what: string,
  ): void {
    const { served, reduced, auto } = message
    const step = { atMs, served, reduced, why: auto?.why ?? null }
    this.steps = [...this.steps, step].slice(-STEPS_MAX)
    this.notes(atMs, what, served)
  }

  private notes(atMs: number, what: string, detail: string | null): void {
    this.events = [...this.events, { atMs, side: 'receiving' as const, what, detail }].slice(
      -TIMELINE_MAX,
    )
  }

  /** How long the picture has stood at that moment, when that is long. */
  private standing(atMs: number): number {
    const stoodMs =
      this.lastPictureMs === null || this.ended !== null ? 0 : atMs - this.lastPictureMs
    return stoodMs > STANDS_MS ? stoodMs : 0
  }

  private stands(atMs: number): void {
    const stoodMs = this.standing(atMs)
    if (stoodMs === 0) return
    this.stoodStill += 1
    this.stoodStillLongestMs = Math.max(this.stoodStillLongestMs, stoodMs)
    this.notes(atMs, 'stood still', `${String(Math.round(stoodMs))} ms`)
  }
}
