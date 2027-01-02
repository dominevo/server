import { AUTO_HOLD_MAX_MS } from './limits.js'
import type { SessionClock } from './session-clock.js'

/**
 * The time for which "Automatic" stays where it stands (D1354). A page that writes the live stream
 * to a file asks for it, and asks again before the time is over: nothing is held without an end.
 */
export class AutoHold {
  private cancel: (() => void) | null = null

  /** @param over the time ended by itself. */
  constructor(
    private readonly clock: SessionClock,
    private readonly over: () => void,
  ) {}

  get on(): boolean {
    return this.cancel !== null
  }

  /** Begins the time, or begins it again. @returns how long it lasts from now. */
  start(): number {
    this.cancel?.()
    const cancel = this.clock.after(AUTO_HOLD_MAX_MS, () => {
      if (this.cancel !== cancel) return
      this.cancel = null
      this.over()
    })
    this.cancel = cancel
    return AUTO_HOLD_MAX_MS
  }

  /** @returns whether anything was held. */
  end(): boolean {
    const { cancel } = this
    if (cancel === null) return false
    this.cancel = null
    cancel()
    return true
  }
}
