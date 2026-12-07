import type { IScopedLogger } from '@dominevo/types'
import type { AnalysisGate } from './analysis-gate.js'

/** How often a parked backlog looks at the gate again. */
export const BACKLOG_RECHECK_MS = 60_000

export type AnalysisLane = 'urgent' | 'backlog'

/** The slice of the gate the lanes read; an absent gate means the backlog is always open. */
export type BacklogGate = Pick<AnalysisGate, 'backlogVerdict'>

export interface LaneQueueDeps<T> {
  readonly keyOf: (item: T) => string
  readonly run: (item: T) => Promise<void>
  /** A job that threw; the queue goes on. */
  readonly onError: (item: T, error: unknown) => void
  readonly gate: BacklogGate | undefined
  readonly logger: IScopedLogger
}

/**
 * Two FIFO lanes drained one job at a time. Urgent always goes first; a backlog job starts only while the
 * gate is open (checked between jobs, a running job is never aborted). With only backlog left and the gate
 * closed the drain parks on ONE timer and looks again every minute.
 */
export class LaneQueue<T> {
  private readonly urgent: T[] = []
  private readonly backlog: T[] = []
  private readonly queued = new Set<string>()
  private running = false
  private idle: Promise<void> = Promise.resolve()
  private timer: NodeJS.Timeout | null = null
  private paused = false

  constructor(private readonly deps: LaneQueueDeps<T>) {}

  /** Waiting jobs, both lanes. */
  get waiting(): number {
    return this.urgent.length + this.backlog.length
  }

  /** `true` when the item was added; a queued backlog item asked for as urgent moves up. */
  add(item: T, lane: AnalysisLane): boolean {
    const key = this.deps.keyOf(item)
    if (this.queued.has(key)) {
      if (lane === 'urgent' && this.promote(key)) this.kick()
      return false
    }
    this.queued.add(key)
    ;(lane === 'urgent' ? this.urgent : this.backlog).push(item)
    this.kick()
    return true
  }

  /** Resolves when nothing runs and nothing can start now (a parked backlog counts as settled). */
  settled(): Promise<void> {
    return this.idle
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.urgent.length = 0
    this.backlog.length = 0
    this.queued.clear()
  }

  /** `true` when a waiting backlog item moved to the urgent lane. */
  private promote(key: string): boolean {
    const at = this.backlog.findIndex((item) => this.deps.keyOf(item) === key)
    if (at < 0) return false
    const [item] = this.backlog.splice(at, 1)
    if (item === undefined) return false
    this.urgent.push(item)
    return true
  }

  private kick(): void {
    if (this.running) return
    this.running = true
    // A tick later, so a sweep that adds many items is seen whole (urgent ones first) when the drain starts.
    this.idle = Promise.resolve().then(() => this.drain())
  }

  private next(): T | undefined {
    const urgent = this.urgent.shift()
    if (urgent !== undefined) return urgent
    if (this.backlog.length === 0) return undefined
    const verdict = this.deps.gate?.backlogVerdict() ?? { open: true }
    if (!verdict.open) {
      if (!this.paused) {
        this.paused = true
        this.deps.logger.info('analysis backlog paused', {
          meta: { reason: verdict.reason, waiting: this.backlog.length },
        })
      }
      this.park()
      return undefined
    }
    if (this.paused) {
      this.paused = false
      this.deps.logger.info('analysis backlog resumed', {
        meta: { waiting: this.backlog.length },
      })
    }
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    return this.backlog.shift()
  }

  private park(): void {
    if (this.timer !== null) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.kick()
    }, BACKLOG_RECHECK_MS)
    this.timer.unref()
  }

  private async drain(): Promise<void> {
    try {
      for (let item = this.next(); item !== undefined; item = this.next()) {
        try {
          await this.deps.run(item)
        } catch (error) {
          this.deps.onError(item, error)
        } finally {
          this.queued.delete(this.deps.keyOf(item))
        }
      }
    } finally {
      this.running = false
    }
  }
}
