import type { IEventBus, IScopedLogger } from '@dominevo/types'
import type { PictureClock } from './picture-clock.js'
import type { SessionClock } from './session-clock.js'
import { type RunAnchor, ValueClock } from './value-clock.js'
import { BusValueFeed, type TrackedFrameMoment, type ValueFeed } from './value-feed.js'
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
}

/**
 * The values of the camera of one live stream, on the timeline of that stream (planning#1769).
 * For now it measures only: each tracked frame is placed, and how far it stands behind the pictures
 * is written to the log. Nothing is sent to the page.
 *
 * It watches from the first run to the end of the stream, so a camera nobody watches costs nothing.
 * The pictures never depend on it: whatever fails here is written once, and the stream goes on
 * without its values.
 */
export class StreamValues {
  private readonly valueClock: ValueClock
  private readonly offsets: ValueOffsets
  private unwatch: (() => void) | null = null
  private closed = false

  constructor(private readonly context: StreamValuesContext) {
    const { stream, deviceId, clock, sources } = context
    this.valueClock = new ValueClock(context.pictures)
    this.offsets = new ValueOffsets({ stream, deviceId, clock, log: sources.offsetLog })
  }

  /** A run begins, after the clock of the pictures was set for it. */
  begin(run: number, anchor: RunAnchor, newestTimeMs: number): void {
    this.guarded(() => {
      this.valueClock.begin(anchor, newestTimeMs)
      this.offsets.begin(run)
      const { sources, deviceId } = this.context
      this.unwatch ??= sources.feed.watchTrackedFrames(deviceId, (frame) => this.tracked(frame))
    })
  }

  /** A picture of the stream, sent or not. */
  came(timeMs: number): void {
    this.guarded(() => this.valueClock.came(timeMs))
  }

  close(): void {
    this.guarded(() => this.offsets.close())
    this.end()
  }

  private tracked({ capturedAt, runnerNodeId }: TrackedFrameMoment): void {
    this.guarded(() => {
      const { clock } = this.context
      const place = this.valueClock.place(capturedAt, clock.now(), clock.wallNow())
      if (place !== null) this.offsets.note(place, runnerNodeId)
    })
  }

  private guarded(run: () => void): void {
    if (this.closed) return
    try {
      run()
    } catch (err) {
      this.failed(err)
      this.end()
    }
  }

  /** Stops watching. Never throws. */
  private end(): void {
    this.closed = true
    const unwatch = this.unwatch
    this.unwatch = null
    try {
      unwatch?.()
    } catch (err) {
      this.failed(err)
    }
  }

  private failed(err: unknown): void {
    const { sources, deviceId, stream } = this.context
    sources.offsetLog.placingFailed(deviceId, stream, err)
  }
}
