/**
 * Listens to libav's lines at ERROR and worse (D1245). While a callback is set
 * libav writes nothing by itself, whatever the level: an ERROR line is only
 * counted, and a FATAL one is handed over to be written too.
 */
type NodeAvLog = typeof import('node-av').Log
type NodeAvLevels = Pick<typeof import('node-av/constants'), 'AV_LOG_FATAL' | 'AV_LOG_ERROR'>

export interface LibavErrorListener {
  /** Every line at ERROR or worse, FATAL included. */
  readonly onError: (message: string) => void
  /** A line at FATAL or worse. */
  readonly onFatal: (message: string) => void
}

export function listenToLibavErrors(
  log: NodeAvLog,
  levels: NodeAvLevels,
  { onError, onFatal }: LibavErrorListener,
): void {
  log.setLevel(levels.AV_LOG_FATAL)
  log.setCallback(
    (level, message) => {
      const line = message.trim()
      onError(line)
      if (level <= levels.AV_LOG_FATAL) onFatal(line)
    },
    { maxLevel: levels.AV_LOG_ERROR },
  )
}

/** At most one FATAL line per interval, which then names how many were held back. */
export const FATAL_LINE_INTERVAL_MS = 10_000

/** Decides which FATAL lines are written. Pure: the time is passed in. */
export class FatalLineLimiter {
  private lastWrittenAt: number | null = null
  private heldBack = 0

  /** The line to write now, or null when it is only counted. */
  offer(message: string, now: number): string | null {
    if (this.lastWrittenAt !== null && now - this.lastWrittenAt < FATAL_LINE_INTERVAL_MS) {
      this.heldBack += 1
      return null
    }
    const more = this.heldBack > 0 ? ` (${String(this.heldBack)} more since the last one)` : ''
    this.lastWrittenAt = now
    this.heldBack = 0
    return `${message}${more}`
  }
}
