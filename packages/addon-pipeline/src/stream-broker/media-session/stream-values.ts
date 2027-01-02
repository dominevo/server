import { errMsg, type IEventBus, type IScopedLogger } from '@dominevo/types'
import type { PictureClock } from './picture-clock.js'
import type { SessionClock } from './session-clock.js'
import type { ServedValueKind, ValueGrant } from './value-access.js'
import { type RunAnchor, ValueClock, type ValuePlace } from './value-clock.js'
import {
  BusValueFeed,
  type MotionOfCamera,
  type SoundWindow,
  type TrackedFrame,
  type ValueFeed,
} from './value-feed.js'
import { type ValueLane, ValueSender } from './value-sender.js'
import { audioLevelOf, boxesOf, motionOf, UnreadableValue } from './value-shapes.js'
import { ValueOffsetLog } from './value-offset-log.js'
import { ValueOffsets } from './value-offsets.js'

/** Where the values of cameras come from and where their offsets are written: one for all sessions. */
export interface StreamValueSources {
  readonly feed: ValueFeed
  readonly offsetLog: ValueOffsetLog
}

export interface BusValueSourcesDeps {
  readonly eventBus: Pick<IEventBus, 'subscribe'>
  /** Not the log of a connection: these lines are bounded by themselves. */
  readonly logger: Pick<IScopedLogger, 'info' | 'warn'>
  /** Monotonic ms. */
  readonly now?: () => number
}

/** The values of the bus, for every connection of a process. */
export function busValueSources(deps: BusValueSourcesDeps): StreamValueSources {
  const { logger, now } = deps
  return { feed: new BusValueFeed(deps), offsetLog: new ValueOffsetLog(logger, now) }
}

export interface StreamValuesContext {
  readonly stream: number
  readonly deviceId: number
  readonly clock: SessionClock
  readonly sources: StreamValueSources
  /** The clock of the pictures of this stream. */
  readonly pictures: PictureClock
  /** Where its values leave: behind its sound and its pictures. */
  readonly lane: ValueLane
  readonly logger: Pick<IScopedLogger, 'warn'>
  /** The kinds the stream is given now. Absent: none, and the values are only measured. */
  readonly grant?: ValueGrant
}

/** What is watched for a stream besides its tracked frames, which are measured in any case. */
type WatchedKind = Exclude<ServedValueKind, 'boxes'>

/**
 * The values of the camera of one live stream, on the timeline of that stream (planning#1769).
 * Each tracked frame is placed, and how far it stands behind the pictures is written to the log.
 * The kinds the stream is given (D1354) are built from what the bus says of the camera and handed
 * to a {@link ValueSender}: boxes from the tracked frames, motion from the analysis of a picture,
 * the sound level from an analysed window.
 *
 * It watches the tracked frames from the first run to the end of the stream, and motion and sound
 * only while the stream is given them, so a camera nobody watches costs nothing. The pictures never
 * depend on it: a value that cannot be read or placed is written once per kind, and the stream goes
 * on.
 */
export class StreamValues {
  private readonly valueClock: ValueClock
  private readonly offsets: ValueOffsets
  private readonly sender: ValueSender
  private given: readonly ServedValueKind[]
  private unwatch: (() => void) | null = null
  private readonly watched = new Map<WatchedKind, () => void>()
  private readonly unfollow: () => void
  private readonly failuresSaid = new Set<ServedValueKind>()
  private begun = false
  private measures = true
  private closed = false

  constructor(private readonly context: StreamValuesContext) {
    const { stream, deviceId, clock, sources, lane, grant } = context
    this.valueClock = new ValueClock(context.pictures)
    this.offsets = new ValueOffsets({ stream, deviceId, clock, log: sources.offsetLog })
    this.sender = new ValueSender({ stream, clock, lane })
    this.given = grant?.given ?? []
    this.unfollow = grant?.follow((given) => this.give(given)) ?? (() => {})
  }

  /** A run begins, after the clock of the pictures was set for it. */
  begin(run: number, anchor: RunAnchor, newestTimeMs: number): void {
    this.guarded(() => {
      this.valueClock.begin(anchor, newestTimeMs)
      this.sender.begin(run)
      this.measured(() => this.offsets.begin(run))
      this.begun = true
      const { sources, deviceId } = this.context
      this.unwatch ??= sources.feed.watchTrackedFrames(deviceId, (frame) => this.tracked(frame))
      this.watchGiven()
    })
  }

  /** A picture of the stream, sent or not. */
  came(timeMs: number): void {
    this.guarded(() => this.valueClock.came(timeMs))
  }

  close(): void {
    if (this.closed) return
    this.measured(() => this.offsets.close())
    this.end()
  }

  /** What the pictures call never reaches them: the stream goes on without its values. */
  private guarded(run: () => void): void {
    if (this.closed) return
    try {
      run()
    } catch (err) {
      const { sources, deviceId, stream } = this.context
      sources.offsetLog.placingFailed(deviceId, stream, err)
      this.end()
    }
  }

  /** Gives every subscription back. Never throws. */
  private end(): void {
    this.closed = true
    this.unfollow()
    this.sender.close()
    this.given = []
    this.watchGiven()
    this.ended(this.unwatch)
    this.unwatch = null
  }

  /** The stream is given these kinds from now on. None: it watches nothing but what it measures. */
  private give(given: readonly ServedValueKind[]): void {
    if (this.closed) return
    this.given = given
    this.sender.keep(given)
    this.watchGiven()
  }

  /** Watches what is given and not watched yet, and gives back what is watched and not given. */
  private watchGiven(): void {
    const { feed } = this.context.sources
    const { deviceId } = this.context
    // A feed that cannot be asked is said once for the kind; the others are still watched.
    const watches: Readonly<Record<WatchedKind, () => () => void>> = {
      motion: () => feed.watchMotion(deviceId, (motion) => this.motion(motion)),
      audioLevel: () => feed.watchSoundWindows(deviceId, (window) => this.sound(window)),
    }
    for (const kind of ['motion', 'audioLevel'] as const) {
      const wanted = this.begun && !this.closed && this.given.includes(kind)
      const unwatch = this.watched.get(kind)
      if (wanted && unwatch === undefined) {
        this.taken(kind, () => void this.watched.set(kind, watches[kind]()))
      }
      if (wanted || unwatch === undefined) continue
      this.watched.delete(kind)
      this.ended(unwatch)
    }
  }

  private tracked(frame: TrackedFrame): void {
    if (this.closed) return
    const { capturedAt, runnerNodeId } = frame
    let place: ValuePlace | null = null
    this.taken('boxes', () => {
      place = this.placed(typeof capturedAt === 'number' ? capturedAt : undefined)
    })
    const placedAt: ValuePlace | null = place
    if (placedAt === null) return
    this.measured(() =>
      this.offsets.note(placedAt, typeof runnerNodeId === 'string' ? runnerNodeId : undefined),
    )
    // A kind that is not given is never built, whatever the bus says of the camera.
    if (!this.given.includes('boxes')) return
    this.taken('boxes', () => this.sender.put('boxes', timeOf(placedAt), { boxes: boxesOf(frame) }))
  }

  private motion(said: MotionOfCamera): void {
    if (this.closed || !this.given.includes('motion')) return
    this.taken('motion', () => {
      const { capturedAt } = said.motion
      const place = this.placed(typeof capturedAt === 'number' ? capturedAt : undefined)
      if (place !== null) this.sender.put('motion', timeOf(place), { motion: motionOf(said) })
    })
  }

  private sound(window: SoundWindow): void {
    if (this.closed || !this.given.includes('audioLevel')) return
    this.taken('audioLevel', () => {
      // Its own moment is the start of a window that is over: the level is said from now on.
      const place = this.placed(undefined)
      if (place === null) return
      const fromMs = timeOf(place)
      const audioLevel = audioLevelOf(window, fromMs)
      if (audioLevel !== null) this.sender.put('audioLevel', fromMs, { audioLevel })
    })
  }

  /** `null` before the first run: there is no timeline to stand on. */
  private placed(capturedAt: number | undefined): ValuePlace | null {
    const { clock } = this.context
    return this.valueClock.place(capturedAt, clock.now(), clock.wallNow())
  }

  /** A value that cannot be read or placed costs the stream that one value, and one line per kind. */
  private taken(kind: ServedValueKind, take: () => void): void {
    try {
      take()
    } catch (err) {
      if (this.failuresSaid.has(kind)) return
      this.failuresSaid.add(kind)
      const { logger, deviceId, stream } = this.context
      logger.warn('media stream value left out', {
        tags: { deviceId },
        meta: { stream, kind, error: errMsg(err) },
      })
    }
  }

  /** The offsets are a measurement: when it fails it is said once, and only it stops. */
  private measured(measure: () => void): void {
    if (!this.measures) return
    try {
      measure()
    } catch (err) {
      this.measures = false
      const { sources, deviceId, stream } = this.context
      sources.offsetLog.placingFailed(deviceId, stream, err)
    }
  }

  /** Gives a subscription back. Never throws. */
  private ended(unwatch: (() => void) | null): void {
    try {
      unwatch?.()
    } catch (err) {
      const { sources, deviceId, stream } = this.context
      sources.offsetLog.placingFailed(deviceId, stream, err)
    }
  }
}

/** The time of a message: a whole number of ms on the timeline of the stream, never negative. */
function timeOf({ timeMs }: ValuePlace): number {
  if (!Number.isFinite(timeMs) || timeMs < 0) throw new UnreadableValue(`a time of ${timeMs}`)
  return Math.round(timeMs)
}
