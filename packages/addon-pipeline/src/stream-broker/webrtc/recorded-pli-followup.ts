import type { FeederState } from '../recorded/recorded-feeder.js'

/**
 * What the recorded feeder was doing when the viewer's PLI was refused
 * (planning#852). Separates "the feeder is parked on a missing ack" from "it is
 * paced and pushing" from "it is idle", which the refusal line alone cannot.
 */
export interface RecordedFeederSnapshot {
  readonly pointer: 'scrubbing' | 'paced' | 'idle'
  readonly state: FeederState | null
  /** A scrub target is waiting on receiver credit (zero credit, tick not scheduled). */
  readonly parked: boolean
  /** Scrub pushes on the wire that no ack has settled yet. */
  readonly pendingAcks: number
}

/** Reads the live feeder of the session's timeline; null when no feeder is attached. */
export type RecordedFeederProbe = () => RecordedFeederSnapshot | null

/** How long a refused PLI waits for the feeder's next keyframe before saying so. */
export const KEYFRAME_AFTER_PLI_WINDOW_MS = 5_000

export interface RecordedPliFollowUpDeps {
  readonly now: () => number
  /** The fields every follow-up line carries (feeder snapshot, last keyframe push). */
  readonly describe: () => Record<string, unknown>
  readonly emit: (level: 'info' | 'warn', message: string, fields: Record<string, unknown>) => void
  readonly windowMs?: number
}

/**
 * After a PLI is refused because recorded owns the track, the feeder's next
 * keyframe is the only recovery. This says when it arrived — or that nothing
 * came within the window — so a wedged decoder (keyframes land, no frames)
 * reads differently from a feeder that stopped pushing.
 */
export class RecordedPliFollowUp {
  private refusedAtMs: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly deps: RecordedPliFollowUpDeps) {}

  /** A PLI was refused. Only the first one of a wait is timed. */
  onRefused(): void {
    if (this.refusedAtMs !== null) return
    this.refusedAtMs = this.deps.now()
    const windowMs = this.deps.windowMs ?? KEYFRAME_AFTER_PLI_WINDOW_MS
    this.timer = setTimeout(() => {
      this.timer = null
      if (this.refusedAtMs === null) return
      const waitedMs = this.deps.now() - this.refusedAtMs
      this.refusedAtMs = null
      this.deps.emit('warn', 'no recorded keyframe pushed after a refused PLI', {
        waitedMs,
        windowMs,
        ...this.deps.describe(),
      })
    }, windowMs)
    this.timer.unref?.()
  }

  /** The feeder pushed a keyframe access unit. */
  onKeyframePushed(): void {
    if (this.refusedAtMs === null) return
    const afterMs = this.deps.now() - this.refusedAtMs
    this.clear()
    this.deps.emit('info', 'recorded keyframe pushed after a refused PLI', {
      afterMs,
      ...this.deps.describe(),
    })
  }

  dispose(): void {
    this.clear()
  }

  private clear(): void {
    this.refusedAtMs = null
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}
