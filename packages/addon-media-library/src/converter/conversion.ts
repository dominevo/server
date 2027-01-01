/**
 * The conversion behind one stream: which stretch of the film the child is copying, which segments
 * exist, and what a request for one that does not exist does.
 *
 * One child at a time, always. A request close ahead of the child waits for it; any other moves the
 * child there, once the player has stopped jumping. The child stops being read while it is far
 * enough ahead of the player.
 */
import {
  errMsg,
  type IScopedLogger,
  type MediaStreamEndReason,
  type MediaTranscodePlan,
} from '@dominevo/types'
import { Pace, type RecentPace } from './pace.js'
import { ConverterFailed, type FilmJob, type FilmPiece } from './runner.js'
import type { SegmentStore } from './segment-store.js'

/** How much is ready ahead of what the player asked for, at most. */
export const AHEAD_SEC = 60
/** How much stays on the disk behind it. */
export const BEHIND_SEC = 120
/** A segment at most this far past the child is waited for; further, the child moves. */
export const WAIT_AHEAD_SEC = 15
/** A player that is being dragged along the bar asks for many places: only the last one counts. */
export const SETTLE_MS = 300
/** How long a request is held for its segment. */
export const HOLD_MS = 20_000

/** The tables and the real keyframes agree within 2 ms; a frame lasts at least 8. */
const SAME_TIME_SEC = 0.005
/** Some files are entered one keyframe early when the seek names the keyframe itself. */
const SEEK_PAST_SEC = 0.2
/**
 * A rendition is decoded, so its child begins at the first picture at or after the seek: named a
 * millisecond early, that is the segment's own first picture whatever the rounding.
 */
const SEEK_BEFORE_SEC = 0.001

export type FilmReader = (job: FilmJob, signal: AbortSignal) => AsyncGenerator<FilmPiece>

export interface ConversionDeps {
  readonly path: string
  readonly plan: MediaTranscodePlan
  readonly store: SegmentStore
  readonly read: FilmReader
  readonly logger: IScopedLogger
  readonly tags: Readonly<Record<string, string>>
  /** Whether the disk may take one more segment. */
  readonly mayWrite: () => boolean
  /** The conversion cannot go on. Called once at most. */
  readonly onFault: (
    reason: MediaStreamEndReason,
    detail: Readonly<Record<string, unknown>>,
  ) => void
  readonly now: () => number
  readonly settleMs?: number
  readonly holdMs?: number
  /** How much of the latest work the pace is read on (`recent`). */
  readonly paceStretchMs?: number
}

/** The latest work a pace is read on, when the stream says no other. */
export const PACE_STRETCH_MS = 30_000

/** The whole life of a conversion, for the log. */
export interface ConversionProduced {
  readonly filmSec: number
  /** Seconds of film a second of work, one decimal; `null` before any work. */
  readonly speed: number | null
  readonly workedMs: number
}

/** `late`: not in time, ask again. `stopped`: the conversion was stopped while waiting. */
export type SegmentAnswer = 'ready' | 'late' | 'stopped'

interface Waiter {
  readonly index: number
  readonly settle: (answer: SegmentAnswer) => void
}

interface Run {
  readonly abort: AbortController
  done: Promise<void>
}

class Fault extends Error {
  constructor(
    readonly reason: MediaStreamEndReason,
    message: string,
  ) {
    super(message)
  }
}

/** The child began after the keyframe it was sent to. */
class LandedLate extends Error {
  constructor() {
    super('the converter did not begin at the segment it was sent to')
  }
}

export class Conversion {
  private run: Run | null = null
  /** The segment the child is writing, or is on its way to; `null`: nothing is being made. */
  private cursor: number | null = null
  private header: Uint8Array | null = null
  private playhead: number
  private readonly waiters = new Set<Waiter>()
  private readonly wakers = new Set<() => void>()
  private pendingSeek: { readonly target: number; readonly timer: NodeJS.Timeout } | null = null
  /** Starts and stops of the child, one after the other. It never rejects: see `next`. */
  private work: Promise<void> = Promise.resolve()
  /** Over for good: it faulted, or its stream ended. */
  private over = false
  /** Counts the stops: a request that was already on its way must not start the child again. */
  private stops = 0
  private readonly openedAt: number
  private firstSegmentLogged = false
  private readonly speed = { filmSec: 0, wallMs: 0 }
  /**
   * Since when the child has worked without its work being counted; `null`: no child, or one that
   * waits for its player.
   */
  private workMark: number | null = null
  private readonly pace: Pace

  constructor(private readonly deps: ConversionDeps) {
    this.playhead = this.segmentAt(deps.plan.startSec)
    this.openedAt = deps.now()
    this.pace = new Pace(deps.paceStretchMs ?? PACE_STRETCH_MS)
  }

  /** Copy from where the player starts, before it asks. */
  begin(): void {
    this.moveTo(this.playhead)
  }

  /** How long a child has worked in all, its waits for the player left out. */
  private get workedMs(): number {
    const running = this.workMark === null ? 0 : this.deps.now() - this.workMark
    return this.speed.wallMs + Math.max(0, running)
  }

  /** The film made in the latest work: what "slower than the film plays" is judged on. */
  get recent(): RecentPace {
    return this.pace.recent(this.workedMs)
  }

  /** `workedMs`: how long a child worked for `filmSec`, its waits for the player left out. */
  get produced(): ConversionProduced {
    const { filmSec } = this.speed
    const wallMs = this.workedMs
    return {
      filmSec: Math.round(filmSec),
      speed: wallMs > 0 ? Math.round((filmSec * 10_000) / wallMs) / 10 : null,
      workedMs: Math.max(0, wallMs),
    }
  }

  /** The header every segment needs; `null` when it is not there in time. */
  async init(signal: AbortSignal): Promise<Uint8Array | null> {
    if (this.header !== null) return this.header
    if (this.cursor === null && this.pendingSeek === null) this.moveTo(this.playhead)
    const deadline = this.deps.now() + this.holdMs
    while (this.header === null && !signal.aborted && !this.over) {
      const left = deadline - this.deps.now()
      if (left <= 0) break
      await this.changed(left, signal)
    }
    return this.header
  }

  async segment(index: number, signal: AbortSignal): Promise<SegmentAnswer> {
    if (this.over) return 'stopped'
    const { stops } = this
    this.playhead = index
    this.notify()
    try {
      await this.deps.store.prune((kept) => this.end(kept) >= this.start(index) - BEHIND_SEC)
    } catch (error) {
      this.fault(error)
      return 'stopped'
    }
    if (this.stops !== stops) return 'stopped'
    if (this.deps.store.has(index)) return 'ready'
    if (signal.aborted) return 'late'
    return new Promise((resolve) => {
      const waiter: Waiter = {
        index,
        settle: (answer) => {
          clearTimeout(timer)
          signal.removeEventListener('abort', leave)
          this.waiters.delete(waiter)
          resolve(answer)
        },
      }
      const leave = (): void => waiter.settle('late')
      const timer = setTimeout(leave, this.holdMs)
      signal.addEventListener('abort', leave, { once: true })
      this.waiters.add(waiter)
      if (this.isComing(index)) this.cancelSeek()
      else this.seekSoon(index)
    })
  }

  /** Stop for good: whatever is asked from now on, no child starts. */
  close(): Promise<void> {
    this.over = true
    return this.stop()
  }

  /** Stop the child and forget what is being waited for. The finished segments stay. */
  async stop(): Promise<void> {
    this.stops += 1
    this.cancelSeek()
    this.cursor = null
    for (const waiter of [...this.waiters]) waiter.settle('stopped')
    this.next(() => this.endRun())
    this.run?.abort.abort()
    await this.work
  }

  // ── where the child is ─────────────────────────────────────────────────

  private get holdMs(): number {
    return this.deps.holdMs ?? HOLD_MS
  }

  private get starts(): readonly number[] {
    return this.deps.plan.segmentStartsSec
  }

  private start(index: number): number {
    return this.starts[index] ?? this.deps.plan.durationSec
  }

  private end(index: number): number {
    return this.start(index + 1)
  }

  private segmentAt(sec: number): number {
    const next = this.starts.findIndex((start) => start > sec)
    return next === -1 ? this.starts.length - 1 : Math.max(0, next - 1)
  }

  private isComing(index: number): boolean {
    const { cursor } = this
    if (cursor === null || index < cursor) return false
    return index <= cursor + 1 || this.start(index) - this.start(cursor) <= WAIT_AHEAD_SEC
  }

  private cancelSeek(): void {
    if (this.pendingSeek !== null) clearTimeout(this.pendingSeek.timer)
    this.pendingSeek = null
  }

  private seekSoon(target: number): void {
    this.cancelSeek()
    const timer = setTimeout(() => {
      this.pendingSeek = null
      // A player asks for the next segment before it has this one: begin at the earliest of the
      // group, or that one would never be made. Nobody waiting any more: nothing to do.
      const wanted = [...this.waiters]
        .map((waiter) => waiter.index)
        .filter(
          (index) => index <= target && this.start(target) - this.start(index) <= WAIT_AHEAD_SEC,
        )
      if (wanted.length > 0) this.moveTo(Math.min(...wanted))
    }, this.deps.settleMs ?? SETTLE_MS)
    this.pendingSeek = { target, timer }
  }

  /** A step that fails ends the conversion: left in the queue, it would refuse every later one. */
  private next(step: () => Promise<void>): void {
    this.work = this.work.then(step).catch((error: unknown) => this.fault(error))
  }

  private moveTo(index: number): void {
    const moved = this.run !== null || this.header !== null
    this.cursor = index
    this.run?.abort.abort()
    this.next(async () => {
      await this.endRun()
      if (this.over) return
      // The child writes forward from here: it must not meet what an earlier one left.
      await this.deps.store.prune((kept) => kept < index)
      if (moved)
        this.deps.logger.info('conversion restarted', {
          tags: this.deps.tags,
          meta: { seekSec: this.start(index) },
        })
      const run: Run = { abort: new AbortController(), done: Promise.resolve() }
      this.run = run
      run.done = this.follow(run, index)
    })
  }

  private async endRun(): Promise<void> {
    const { run } = this
    if (run === null) return
    run.abort.abort()
    this.notify()
    await run.done
    if (this.run === run) this.run = null
  }

  // ── reading the child ──────────────────────────────────────────────────

  private async follow(run: Run, from: number): Promise<void> {
    this.workMark = this.deps.now()
    this.pace.started(this.workedMs)
    const room = async (index: number): Promise<void> => {
      // The wait for the player is not the child's work: nothing is counted while it lasts.
      this.countWork()
      this.workMark = null
      while (
        !run.abort.signal.aborted &&
        index > this.playhead + 1 &&
        this.start(index) - this.start(this.playhead) > AHEAD_SEC
      )
        await this.changed(null, run.abort.signal)
      this.workMark = this.deps.now()
    }
    try {
      if (this.deps.plan.rendition !== undefined)
        await this.copy(run, from, this.start(from) - SEEK_BEFORE_SEC, room)
      else
        try {
          await this.copy(run, from, this.start(from) + SEEK_PAST_SEC, room)
        } catch (error) {
          // Two keyframes closer than the step past the first: enter at the keyframe itself.
          if (!(error instanceof LandedLate)) throw error
          await this.copy(run, from, this.start(from), room)
        }
    } catch (error) {
      if (!run.abort.signal.aborted) this.fault(error)
    } finally {
      await this.deps.store.abandon().catch((error: unknown) => {
        this.deps.logger.warn('an unfinished segment could not be deleted', {
          tags: this.deps.tags,
          meta: { error: errMsg(error) },
        })
      })
      this.countWork()
      this.workMark = null
      this.pace.stopped()
      // A child that reached the end of the film is not "coming" any more.
      if (this.run === run && !run.abort.signal.aborted) {
        this.run = null
        this.cursor = null
      }
      this.notify()
    }
  }

  private async copy(
    run: Run,
    from: number,
    seekSec: number,
    room: (index: number) => Promise<void>,
  ): Promise<void> {
    const { path, plan, store, read } = this.deps
    const { signal } = run.abort
    const last = this.starts.length - 1
    let writing: number | null = null

    for await (const piece of read({ path, plan, seekSec: from === 0 ? null : seekSec }, signal)) {
      if (piece.kind === 'init') {
        this.accept(piece.bytes)
        continue
      }
      const { time } = piece
      if (time !== null) this.pace.picture(this.workedMs, time.startSec)
      if (time?.key === true) {
        if (writing === null) {
          if (from === 0 || Math.abs(time.startSec - this.start(from)) <= SAME_TIME_SEC) {
            await this.openSegment(from)
            writing = from
          } else if (time.startSec > this.start(from)) throw new LandedLate()
        } else if (writing < last && time.startSec >= this.end(writing) - SAME_TIME_SEC) {
          if (time.startSec > this.end(writing) + SAME_TIME_SEC)
            throw new Fault('converter-failed', 'a keyframe is not where the file says it is')
          await this.finishSegment(writing)
          await room(writing + 1)
          if (signal.aborted) return
          writing += 1
          await this.openSegment(writing)
        }
      }
      // Before the first one: the stretch between the keyframe the child entered at and ours.
      if (writing !== null) await store.append(piece.bytes)
      if (signal.aborted) return
    }
    if (signal.aborted) return
    if (writing === null) throw new LandedLate()
    if (writing < last) throw new Fault('converter-failed', 'the film ended before its own length')
    await this.finishSegment(writing)
  }

  /** Add the work since the mark to the total. */
  private countWork(): void {
    if (this.workMark === null) return
    const now = this.deps.now()
    this.speed.wallMs += Math.max(0, now - this.workMark)
    this.workMark = now
  }

  private accept(header: Uint8Array): void {
    if (this.header === null) {
      this.header = header
      this.notify()
    } else if (Buffer.compare(this.header, header) !== 0)
      throw new Fault('format-changed', 'two starts of the converter gave two headers')
  }

  private async openSegment(index: number): Promise<void> {
    if (!this.deps.mayWrite()) throw new Fault('disk-full', 'the limit of the temporary files')
    this.cursor = index
    await this.deps.store.begin(index)
  }

  private async finishSegment(index: number): Promise<void> {
    await this.deps.store.complete()
    this.speed.filmSec += this.end(index) - this.start(index)
    if (!this.firstSegmentLogged) {
      this.firstSegmentLogged = true
      this.deps.logger.info('conversion first segment', {
        tags: this.deps.tags,
        meta: { ms: this.deps.now() - this.openedAt },
      })
    }
    for (const waiter of [...this.waiters]) if (waiter.index === index) waiter.settle('ready')
  }

  private fault(error: unknown): void {
    if (this.over) return
    this.over = true
    this.cancelSeek()
    for (const waiter of [...this.waiters]) waiter.settle('stopped')
    this.notify()
    const noSpace = error instanceof Error && 'code' in error && error.code === 'ENOSPC'
    const reason =
      error instanceof Fault ? error.reason : noSpace ? 'disk-full' : 'converter-failed'
    this.deps.onFault(reason, {
      error: errMsg(error),
      ...(error instanceof ConverterFailed
        ? { exitCode: error.exitCode, stderr: error.stderrTail }
        : {}),
    })
  }

  // ── waiting ────────────────────────────────────────────────────────────

  private notify(): void {
    for (const wake of [...this.wakers]) wake()
  }

  /** Until something moved, `ms` passed, or the signal fired. */
  private changed(ms: number | null, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve()
    return new Promise((resolve) => {
      const wake = (): void => {
        if (timer !== null) clearTimeout(timer)
        signal.removeEventListener('abort', wake)
        this.wakers.delete(wake)
        resolve()
      }
      const timer = ms === null ? null : setTimeout(wake, ms)
      signal.addEventListener('abort', wake, { once: true })
      this.wakers.add(wake)
    })
  }
}
