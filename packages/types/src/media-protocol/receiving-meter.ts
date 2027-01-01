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
  LiveSoundCarried,
  LiveTimelineEvent,
} from './live-test-report.js'

/** No picture for so long is a picture that stands. */
const STANDS_MS = 500
/** A frame of sound that comes so much later than the one before it had room for another. */
const HOLE_FACTOR = 1.5
/** One place less than a report holds: the last word of the hub is added to it. */
const TIMELINE_MAX = 1_023
const STEPS_MAX = 256

/** The lateness of one kind of media, and the holes in it. Each run has a clock of its own. */
class Arrivals {
  private first: { readonly at: number; readonly timeMs: number } | null = null
  private early = 0
  /** Of this run, against its best so far. */
  private late: number[] = []
  /** Of the runs before it, each against its own best. */
  private readonly before: number[] = []
  private lastTimeMs: number | null = null
  private readonly steps: number[] = []
  count = 0

  /** Another run has another clock: what was late in the one before says nothing of it. */
  begins(): void {
    for (const lateMs of this.late) this.before.push(lateMs)
    this.late = []
    this.early = 0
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
    if (stepMs !== null && stepMs > 0) this.steps.push(stepMs)
  }

  /**
   * A frame of this clock came another way. It is not counted here, and the time it covers is
   * not missing: the next step is measured from it.
   */
  elsewhere(timeMs: number): void {
    this.lastTimeMs = Math.max(this.lastTimeMs ?? timeMs, timeMs)
  }

  get lateness(): LiveLateness | null {
    const sorted = [...this.before, ...this.late].sort((one, other) => one - other)
    if (sorted.length < 2) return null
    const at = (part: number): number =>
      Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? 0)
    return { medianMs: at(0.5), p95Ms: at(0.95), maxMs: at(1) }
  }

  /**
   * Where something is missing, judged once all of it is known: the usual step is the middle one,
   * so one frame that was stamped early or late does not set the measure for the rest.
   */
  get holes(): { readonly count: number; readonly missingMs: number } | null {
    if (this.count === 0) return null
    const sorted = this.steps.toSorted((one, other) => one - other)
    const usualMs = sorted[Math.floor(sorted.length / 2)] ?? 0
    const long = this.steps.filter((stepMs) => stepMs > usualMs * HOLE_FACTOR)
    return {
      count: long.length,
      missingMs: long.reduce((sum, stepMs) => sum + stepMs - usualMs, 0),
    }
  }
}

export class ReceivingMeter {
  private openedMs: number | null = null
  private firstPictureMs: number | null = null
  private lastPictureMs: number | null = null
  /** Of the pictures that were there to be shown. */
  private shown: { readonly firstMs: number; readonly lastMs: number } | null = null
  private catchUp = 0
  private endedAtMs: number | null = null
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

  /**
   * @param stream the number the `open` was given. `null`: whichever stream the connection carries,
   *   for one that has a single stream at a time.
   */
  constructor(private readonly stream: number | null) {}

  private isOf(stream: number): boolean {
    return this.stream === null || stream === this.stream
  }

  /** The sound this stream brought, by itself. */
  get soundCarried(): LiveSoundCarried {
    const holes = this.sound.holes
    return {
      frames: this.sound.count,
      holes: holes?.count ?? null,
      missingMs: holes === null ? null : Math.round(holes.missingMs),
      lateness: this.sound.lateness,
    }
  }

  /**
   * A frame of sound of this stream's clock came by another connection, as when the sound of a
   * view moved to one of its own. The time it spent there is no hole here; what came by neither
   * still is one.
   */
  soundElsewhere(timeMs: number): void {
    this.sound.elsewhere(timeMs)
  }

  /**
   * For a meter that was given no number: the stream it followed is over and another one begins
   * on the connection, with a clock of its own. Nothing is missing between the two.
   */
  anotherStream(): void {
    this.run = null
    this.pictures.begins()
    this.sound.begins()
  }

  /** @param atMs since the `open` left. */
  text(message: HubMessage, atMs: number): void {
    // The goodbye of the connection ends its streams too.
    if (message.t === 'bye') return this.ends(message.reason, atMs, 'bye')
    if (!('stream' in message) || !this.isOf(message.stream)) return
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
        return this.ends(message.reason, atMs, 'open refused')
      case 'ended':
        return this.ends(message.reason, atMs, 'ended')
      default:
    }
  }

  /** A whole message of the stream. @param bytes of its payload. */
  media(header: MediaHeader, bytes: number, atMs: number): void {
    if (!this.isOf(header.stream)) return
    if (this.run !== header.run) this.begins(header.run)
    if (header.kind === 'audio-frame') return this.sound.arrived(atMs, header.timeMs)
    if (header.kind !== 'video-unit') return
    this.firstPictureMs ??= atMs
    this.stands(atMs)
    this.lastPictureMs = atMs
    if (header.flags.keyframe) this.keyframes += 1
    // Decoded and not shown, or shown in place of the stream: it came in one go, on no clock.
    if (header.flags.burst || header.flags.still) {
      this.catchUp += 1
      return
    }
    this.pictureBytes += bytes
    this.shown = { firstMs: this.shown?.firstMs ?? atMs, lastMs: atMs }
    this.pictures.arrived(atMs, header.timeMs)
  }

  /** @param atMs now: a picture that stands at the end counts. */
  report(atMs: number): LiveReceivingSide {
    const { firstPictureMs, shown } = this
    const still = this.standing(atMs)
    const overMs = shown === null ? 0 : shown.lastMs - shown.firstMs
    const carried = this.soundCarried
    // No picture at all is not a picture that never stood.
    const saw = firstPictureMs !== null
    return {
      openedMs: this.openedMs,
      firstPictureMs,
      pictures: this.pictures.count,
      catchUp: this.catchUp,
      keyframes: this.keyframes,
      runs: this.runs,
      pictureKbps: overMs > 0 ? Math.round((this.pictureBytes * 8) / overMs) : null,
      leftOut: this.leftOut,
      stoodStill: saw ? this.stoodStill + (still > 0 ? 1 : 0) : null,
      stoodStillLongestMs: saw ? Math.round(Math.max(this.stoodStillLongestMs, still)) : null,
      pictureLateness: this.pictures.lateness,
      soundFrames: carried.frames,
      soundHoles: carried.holes,
      soundMissingMs: carried.missingMs,
      soundLateness: carried.lateness,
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

  /** The hub's word for the end. The first one holds. */
  private ends(reason: string, atMs: number, what: string): void {
    this.ended ??= reason
    this.endedAtMs ??= atMs
    this.notes(atMs, what, reason)
  }

  /** How long the picture has stood at that moment, or had when its stream ended, when that is long. */
  private standing(atMs: number): number {
    const untilMs = this.endedAtMs ?? atMs
    const stoodMs = this.lastPictureMs === null ? 0 : untilMs - this.lastPictureMs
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
