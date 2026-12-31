import { VALUE_OFFSET_MOVED_MS, VALUE_OFFSET_WINDOW_MS } from './limits.js'
import type { SessionLog } from './line-budget.js'
import type { SessionClock } from './session-clock.js'
import type { ValuePlace } from './value-clock.js'

export interface ValueOffsetsContext {
  readonly stream: number
  readonly deviceId: number
  readonly clock: Pick<SessionClock, 'now'>
  readonly logger: Pick<SessionLog, 'info'>
}

/** What came from one node since its last line, or since the stream opened. */
interface NodeWindow {
  readonly startedAt: number
  readonly behindMs: readonly number[]
  readonly sinceRunMs: readonly number[]
  readonly unstamped: number
  /** Values whose own moment lay after the newest picture. */
  readonly ahead: number
  /** Values whose own moment lay before the run. */
  readonly beforeRun: number
}

/** What a line said. `null` median: no value of the window said its moment. */
interface Said {
  readonly medianMs: number | null
}

const UNKNOWN_NODE = 'unknown'

const emptyWindow = (startedAt: number): NodeWindow => ({
  startedAt,
  behindMs: [],
  sinceRunMs: [],
  unstamped: 0,
  ahead: 0,
  beforeRun: 0,
})

/** `null` for none: a median of nothing is not 0. */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle] ?? 0
  return sorted.length % 2 === 1 ? upper : Math.round(((sorted[middle - 1] ?? upper) + upper) / 2)
}

const hasMoved = (said: Said | undefined, medianMs: number | null): boolean => {
  if (said === undefined) return true
  if (said.medianMs === null || medianMs === null) return said.medianMs !== medianMs
  return Math.abs(said.medianMs - medianMs) >= VALUE_OFFSET_MOVED_MS
}

/**
 * How far the values of a live stream are behind its pictures, per node that computed them
 * (planning#1769). One line for the first window of a node, then one only when its median moved,
 * and what was gathered last when the stream closes: a steady offset is said once.
 */
export class ValueOffsets {
  private readonly windows = new Map<string, NodeWindow>()
  private readonly said = new Map<string, Said>()
  private run = 0

  constructor(private readonly context: ValueOffsetsContext) {}

  /** Another run: its clock was set anew, so what was gathered belongs to the one before. */
  begin(run: number): void {
    this.flush()
    this.run = run
  }

  note(place: ValuePlace, runnerNodeId: string | undefined): void {
    const node = runnerNodeId ?? UNKNOWN_NODE
    const now = this.context.clock.now()
    const window = this.windows.get(node) ?? emptyWindow(now)
    const { behindMs, sinceRunMs } = place
    const next: NodeWindow = {
      ...window,
      behindMs: behindMs === null ? window.behindMs : [...window.behindMs, behindMs],
      sinceRunMs: sinceRunMs === null ? window.sinceRunMs : [...window.sinceRunMs, sinceRunMs],
      unstamped: window.unstamped + (place.by === 'unstamped' ? 1 : 0),
      ahead: window.ahead + (place.by === 'held' ? 1 : 0),
      beforeRun: window.beforeRun + (place.by === 'run-start' ? 1 : 0),
    }
    if (now - next.startedAt < VALUE_OFFSET_WINDOW_MS) {
      this.windows.set(node, next)
      return
    }
    this.windows.delete(node)
    this.say(node, next, now)
  }

  /** The stream is over. */
  close(): void {
    this.flush()
  }

  private flush(): void {
    const now = this.context.clock.now()
    for (const [node, window] of this.windows) this.say(node, window, now)
    this.windows.clear()
  }

  private say(node: string, window: NodeWindow, now: number): void {
    const medianMs = medianOf(window.behindMs)
    if (!hasMoved(this.said.get(node), medianMs)) return
    this.said.set(node, { medianMs })
    const { stream, deviceId, logger } = this.context
    logger.info('media stream value offset', {
      tags: { deviceId },
      meta: {
        stream,
        run: this.run,
        runnerNodeId: node,
        values: window.behindMs.length + window.unstamped,
        windowMs: Math.round(now - window.startedAt),
        behindMedianMs: medianMs,
        behindMinMs: window.behindMs.length === 0 ? null : Math.min(...window.behindMs),
        behindMaxMs: window.behindMs.length === 0 ? null : Math.max(...window.behindMs),
        sinceRunMedianMs: medianOf(window.sinceRunMs),
        ahead: window.ahead,
        beforeRun: window.beforeRun,
        unstamped: window.unstamped,
      },
    })
  }
}
