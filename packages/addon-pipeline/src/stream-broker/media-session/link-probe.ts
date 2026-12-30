import { randomBytes } from 'node:crypto'
import { encodeMediaFiller, MEDIA_HEADER_BYTES } from '@dominevo/types'
import { tryBackoffMs } from '../webrtc/try-climb.js'
import { CARRIER_WAITING_MAX_MS, PIECE_BYTES } from './limits.js'
import type { LinkMeter } from './link-meter.js'
import type { MediaScheduler } from './scheduler.js'
import type { SessionClock } from './session-clock.js'

export interface ProbeRequest {
  /** In whose name the filler travels. */
  readonly stream: number
  /** The speed that would be enough, read as long as it is measured. Nobody needs to know how much faster the link is. */
  readonly wantedKbps: number
  /** What the connection confirmed, everything on it together. */
  readonly done: (kbps: number) => void
}

/** The speed is what arrived within this time, or within two round trips where that is longer. */
const MEASURED_OVER_MS = 200
const MEASURED_OVER_ROUND_TRIPS = 2
/** A connection needs some round trips until it uses the link: it is waited for while it grows. */
const GROWS_BY = 1.1
const PROBE_MAX_MS = 1_000
const PROBE_MAX_ROUND_TRIPS = 10
const PROBE_NEVER_OVER_MS = 2_000
const PROBE_MAX_BYTES = 4 * 1024 * 1024
/** What may be on its way at first... */
const FIRST_WINDOW_BYTES = 2 * PIECE_BYTES
/** ...and then so many times what arrived in the last round trip. */
const WINDOW_GROWS_BY = 2

/** After a probe that was too slow the next one waits, twice as long each time. */
const AGAIN_MS = 15_000
const AGAIN_MAX_MS = 60_000

/**
 * ...and never more than this: a carrier ends a connection that has 1 MB waiting, and a fast link that
 * answers in one go would ask for more. It is enough for 30 Mbit/s over a path of 200 ms.
 */
const WINDOW_MAX_BYTES = 768 * 1024

/** Not compressible, so that nothing on the way makes it look faster than video. */
const FILLER = randomBytes(PIECE_BYTES - MEDIA_HEADER_BYTES)

interface Mark {
  readonly at: number
  readonly total: number
}

export interface Measured {
  /** What the connection confirmed, everything on it together. */
  readonly kbps: number
  readonly at: number
}

interface Running {
  readonly request: ProbeRequest
  readonly startedAt: number
  cancelDeadline: () => void
  /** What had arrived, each time something did, the oldest first. */
  marks: readonly Mark[]
  bytes: number
  /** Where the connection stands after the newest filler. */
  filledTo: number
  best: number
  /** May be on its way, everything of the connection together. */
  window: number
}

/**
 * Finds out whether the link of ONE connection carries more than it does now (D1316): a small stream
 * never shows it. Filler leaves only when nothing else waits, and never fills the path at once: what
 * is on its way doubles every round trip, as every transport begins, so the queue it can leave in
 * front of a picture is one round trip at most. It ends as soon as the speed asked for is proven, or
 * does not grow any more.
 *
 * One at a time: two that run together would each measure half of the link.
 */
export class LinkProbe {
  private running: Running | null = null
  private waiting: readonly ProbeRequest[] = []
  private last: Measured | null = null
  private short = 0
  private notBefore = 0

  constructor(
    private readonly meter: LinkMeter,
    private readonly scheduler: MediaScheduler,
    private readonly clock: SessionClock,
  ) {}

  /** The newest answer. It is about the link, so it is worth as much to every other stream. */
  get measured(): Measured | null {
    return this.last
  }

  /** Whether a stream may ask once more: none is at work, and the wait after a slow one is over. */
  get mayRepeat(): boolean {
    return this.running === null && this.isRested
  }

  /** The wait after a slow one is over. One that is asked for now may have to wait its turn. */
  get isRested(): boolean {
    return this.clock.now() >= this.notBefore
  }

  /** Whoever asked says whether that was enough. The wait is one for the whole connection. */
  judged(isEnough: boolean): void {
    this.short = isEnough ? 0 : this.short + 1
    this.notBefore = this.clock.now() + tryBackoffMs(this.short, AGAIN_MS, AGAIN_MAX_MS)
  }

  /** Something else than the speed was in the way, and is not any more. */
  repeatNow(): void {
    this.notBefore = 0
  }

  /** @returns takes it back: `done` is not called any more. */
  ask(request: ProbeRequest): () => void {
    this.waiting = [...this.waiting, request]
    this.startNext()
    return () => {
      this.waiting = this.waiting.filter((other) => other !== request)
      if (this.running?.request !== request) return
      this.stop()
      this.startNext()
    }
  }

  /** Something arrived at the other side. */
  confirmed(): void {
    const { running } = this
    if (running === null) return
    const here = this.mark()
    running.marks = [...running.marks, here]
    const roundTripMs = this.meter.roundTrip ?? 0
    const since = here.at - roundTripMs - CARRIER_WAITING_MAX_MS
    const roundTripAgo = running.marks.findLast(({ at }) => at <= since)
    const arrived = here.total - (roundTripAgo ?? running.marks[0] ?? here).total
    running.window = Math.min(WINDOW_MAX_BYTES, Math.max(running.window, arrived * WINDOW_GROWS_BY))
    // The path may be known only since the probe began.
    const overMs = Math.max(MEASURED_OVER_MS, MEASURED_OVER_ROUND_TRIPS * roundTripMs)
    const kbps = speedAt(running.marks, here.at, overMs)
    if (this.isUsedUp) {
      // Nothing fills the link any more: what arrives from here on is only the streams themselves.
      running.best = Math.max(running.best, speedAt(running.marks, here.at, 0) ?? 0)
      return this.finish()
    }
    if (kbps === null) return
    running.best = Math.max(running.best, kbps)
    if (kbps >= running.request.wantedKbps) return this.finish()
    const before = speedAt(running.marks, here.at - overMs, overMs)
    if (before !== null && kbps < before * GROWS_BY) this.finish()
  }

  /** All the filler there may be was sent, and is at the other side. */
  private get isUsedUp(): boolean {
    const { running } = this
    if (running === null || running.bytes < PROBE_MAX_BYTES) return false
    return this.meter.hasArrived(running.filledTo)
  }

  private mark(): Mark {
    return { at: this.clock.now(), total: this.meter.handedBytes - this.meter.unconfirmedBytes }
  }

  private startNext(): void {
    const [request, ...rest] = this.waiting
    if (this.running !== null || request === undefined) return
    this.waiting = rest
    this.running = {
      request,
      startedAt: this.clock.now(),
      cancelDeadline: this.clock.after(PROBE_MAX_MS, () => this.isLate()),
      marks: [this.mark()],
      bytes: 0,
      filledTo: 0,
      best: 0,
      window: Math.max(FIRST_WINDOW_BYTES, this.meter.unconfirmedBytes + PIECE_BYTES),
    }
    const hasRoom = (): boolean => this.hasRoom
    this.scheduler.fillWith({
      get hasRoom() {
        return hasRoom()
      },
      next: () => {
        if (this.running !== null) {
          this.running.bytes += PIECE_BYTES
          this.running.filledTo = this.meter.handedBytes + PIECE_BYTES
        }
        return encodeMediaFiller(request.stream, FILLER)
      },
    })
  }

  /** The time is over, unless the path is so long that the connection may still be growing. */
  private isLate(): void {
    const { running } = this
    if (running === null) return
    const longest = PROBE_MAX_ROUND_TRIPS * (this.meter.roundTrip ?? 0)
    const left = running.startedAt + Math.min(PROBE_NEVER_OVER_MS, longest) - this.clock.now()
    if (left <= 0) return this.finish()
    running.cancelDeadline = this.clock.after(left, () => this.finish())
  }

  private get hasRoom(): boolean {
    const { running } = this
    if (running === null || running.bytes >= PROBE_MAX_BYTES) return false
    return this.meter.unconfirmedBytes + PIECE_BYTES <= running.window
  }

  private finish(): void {
    const { running } = this
    if (running === null) return
    this.stop()
    const { marks, best, request } = running
    const now = this.clock.now()
    const kbps = best > 0 ? best : (speedAt(marks, now, 0) ?? 0)
    this.last = { kbps, at: now }
    request.done(kbps)
    this.startNext()
  }

  private stop(): void {
    this.running?.cancelDeadline()
    this.running = null
    this.scheduler.fillWith(null)
  }
}

/** Kbit/s over at least `overMs` until `at`; `null` when that is before the first mark. */
function speedAt(marks: readonly Mark[], at: number, overMs: number): number | null {
  const to = marks.findLast((mark) => mark.at <= at)
  if (to === undefined) return null
  const from = overMs === 0 ? marks[0] : marks.findLast((mark) => mark.at <= to.at - overMs)
  if (from === undefined || to.at <= from.at) return null
  return ((to.total - from.total) * 8) / (to.at - from.at)
}
