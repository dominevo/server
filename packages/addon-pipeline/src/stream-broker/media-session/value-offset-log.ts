import { errMsg, type IScopedLogger } from '@dominevo/types'
import { VALUE_OFFSET_LINE_EVERY_MS, VALUE_OFFSET_MOVED_MS } from './limits.js'

/** What one stream gathered of one node, when its window ended. */
export interface OffsetWindow {
  readonly deviceId: number
  readonly stream: number
  readonly run: number
  readonly runnerNodeId: string
  readonly values: number
  /** From its first value to its end: the time it really covers. */
  readonly windowMs: number
  /** `null`: no value of the window said its moment. */
  readonly behindMedianMs: number | null
  readonly behindMinMs: number | null
  readonly behindMaxMs: number | null
  readonly sinceRunMedianMs: number | null
  readonly ahead: number
  readonly beforeRun: number
  readonly unstamped: number
}

interface Said {
  readonly medianMs: number | null
  readonly at: number
}

const hasMoved = (said: Said, medianMs: number | null): boolean => {
  if (said.medianMs === null || medianMs === null) return said.medianMs !== medianMs
  return Math.abs(said.medianMs - medianMs) >= VALUE_OFFSET_MOVED_MS
}

/**
 * The offsets of the values of every stream of this process, in the log (planning#1769). One for
 * all connections: what was said of a camera and node is remembered here, so a page that opens the
 * camera again, or comes back from a recording, does not say an unchanged offset again. A camera
 * and node is said the first time, then only when its median moved, and then at most every
 * {@link VALUE_OFFSET_LINE_EVERY_MS}. These lines are no part of what a connection may write: they
 * cannot use up the lines that say how its streams ended.
 */
export class ValueOffsetLog {
  private readonly said = new Map<string, Said>()
  private readonly failed = new Set<number>()
  private readonly now: () => number

  constructor(
    private readonly logger: Pick<IScopedLogger, 'info' | 'warn'>,
    now?: () => number,
  ) {
    this.now = now ?? (() => performance.now())
  }

  /** @returns whether a line was written. */
  note(window: OffsetWindow): boolean {
    const { deviceId, ...meta } = window
    const key = `${String(deviceId)}/${window.runnerNodeId}`
    const said = this.said.get(key)
    const at = this.now()
    if (said !== undefined) {
      if (!hasMoved(said, window.behindMedianMs)) return false
      if (at - said.at < VALUE_OFFSET_LINE_EVERY_MS) return false
    }
    this.said.set(key, { medianMs: window.behindMedianMs, at })
    this.logger.info('media stream value offset', { tags: { deviceId }, meta })
    return true
  }

  /** The values of a stream could not be placed any more. Said once per camera. */
  placingFailed(deviceId: number, stream: number, err: unknown): void {
    if (this.failed.has(deviceId)) return
    this.failed.add(deviceId)
    this.logger.warn('media stream values: placing failed, the stream goes on without', {
      tags: { deviceId },
      meta: { stream, error: errMsg(err) },
    })
  }
}
