import { VALUE_OFFSET_WINDOW_MS } from './limits.js'
import type { SessionClock } from './session-clock.js'
import type { ValuePlace } from './value-clock.js'
import type { ValueOffsetLog } from './value-offset-log.js'

export interface ValueOffsetsContext {
  readonly stream: number
  readonly deviceId: number
  readonly clock: Pick<SessionClock, 'now' | 'after'>
  readonly log: ValueOffsetLog
}

/** What came from one node since its window began. */
interface NodeWindow {
  readonly startedAt: number
  readonly run: number
  readonly behindMs: readonly number[]
  readonly sinceRunMs: readonly number[]
  readonly unstamped: number
  /** Values whose own moment lay after the newest picture. */
  readonly ahead: number
  /** Values whose own moment lay before the run. */
  readonly beforeRun: number
  /** Ends the wait for its end. */
  readonly cancel: () => void
}

const UNKNOWN_NODE = 'unknown'

/** `null` for none: a median of nothing is not 0. */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle] ?? 0
  return sorted.length % 2 === 1 ? upper : Math.round(((sorted[middle - 1] ?? upper) + upper) / 2)
}

/**
 * How far the values of a live stream are behind its pictures, per node that computed them
 * (planning#1769). A window begins with a value and ends {@link VALUE_OFFSET_WINDOW_MS} later by
 * the clock, whether more values came or not, or earlier with its run or its stream: detections
 * that are hours apart are never one window. Whether a window is written is the
 * {@link ValueOffsetLog}'s to say.
 */
export class ValueOffsets {
  private readonly windows = new Map<string, NodeWindow>()
  private run = 0

  constructor(private readonly context: ValueOffsetsContext) {}

  /** Another run: its clock was set anew, so what was gathered belongs to the one before. */
  begin(run: number): void {
    this.flush()
    this.run = run
  }

  note(place: ValuePlace, runnerNodeId: string | undefined): void {
    const node = runnerNodeId ?? UNKNOWN_NODE
    const window = this.windows.get(node) ?? this.open(node)
    const { behindMs, sinceRunMs } = place
    this.windows.set(node, {
      ...window,
      behindMs: behindMs === null ? window.behindMs : [...window.behindMs, behindMs],
      sinceRunMs: sinceRunMs === null ? window.sinceRunMs : [...window.sinceRunMs, sinceRunMs],
      unstamped: window.unstamped + (place.by === 'unstamped' ? 1 : 0),
      ahead: window.ahead + (place.by === 'held' ? 1 : 0),
      beforeRun: window.beforeRun + (place.by === 'run-start' ? 1 : 0),
    })
  }

  /** The stream is over. */
  close(): void {
    this.flush()
  }

  private open(node: string): NodeWindow {
    const { clock } = this.context
    return {
      startedAt: clock.now(),
      run: this.run,
      behindMs: [],
      sinceRunMs: [],
      unstamped: 0,
      ahead: 0,
      beforeRun: 0,
      cancel: clock.after(VALUE_OFFSET_WINDOW_MS, () => this.end(node)),
    }
  }

  private flush(): void {
    for (const node of this.windows.keys()) this.end(node)
  }

  private end(node: string): void {
    const window = this.windows.get(node)
    if (window === undefined) return
    this.windows.delete(node)
    window.cancel()
    const { stream, deviceId, clock, log } = this.context
    const stamped = window.behindMs.length > 0
    log.note({
      deviceId,
      stream,
      run: window.run,
      runnerNodeId: node,
      values: window.behindMs.length + window.unstamped,
      windowMs: Math.round(clock.now() - window.startedAt),
      behindMedianMs: medianOf(window.behindMs),
      behindMinMs: stamped ? Math.min(...window.behindMs) : null,
      behindMaxMs: stamped ? Math.max(...window.behindMs) : null,
      sinceRunMedianMs: medianOf(window.sinceRunMs),
      ahead: window.ahead,
      beforeRun: window.beforeRun,
      unstamped: window.unstamped,
    })
  }
}
