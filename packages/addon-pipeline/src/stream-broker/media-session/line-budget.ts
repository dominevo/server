import type { IScopedLogger } from '@dominevo/types'
import { LINE_EVERY_MS, LINES_AT_ONCE } from './limits.js'
import type { SessionClock } from './session-clock.js'

/** What a stream writes to. */
export type SessionLog = Pick<IScopedLogger, 'info' | 'warn'>

/**
 * The log of one connection. A page decides how often it opens and closes, and each of them is a
 * line: over the budget they are counted instead, and the last line of the connection says how many.
 */
export class LineBudget implements SessionLog {
  private left = LINES_AT_ONCE
  private countedAt: number
  private skipped = 0

  constructor(
    private readonly logger: SessionLog,
    private readonly clock: SessionClock,
  ) {
    this.countedAt = clock.now()
  }

  get leftOut(): number {
    return this.skipped
  }

  info: SessionLog['info'] = (message, extras) => {
    if (this.take()) this.logger.info(message, extras)
  }

  warn: SessionLog['warn'] = (message, extras) => {
    if (this.take()) this.logger.warn(message, extras)
  }

  private take(): boolean {
    const now = this.clock.now()
    this.left = Math.min(LINES_AT_ONCE, this.left + (now - this.countedAt) / LINE_EVERY_MS)
    this.countedAt = now
    if (this.left < 1) {
      this.skipped += 1
      return false
    }
    this.left -= 1
    return true
  }
}
