/**
 * When a refusal is worth a log line. A refused caller may ask again at any rate, and picks the
 * names it asks with, so both the repeats of one refusal and the number of distinct ones per
 * `scope` (a node, a file) are bounded. What was held back is counted on the next line.
 */
export const REFUSAL_LOG_WINDOW_MS: number = 10 * 60_000
export const REFUSAL_LOG_KEYS_PER_SCOPE = 20

interface ScopeWindow {
  readonly startedAt: number
  readonly keys: ReadonlySet<string>
  readonly suppressed: number
}

export class RefusalLog {
  private readonly windows = new Map<string, ScopeWindow>()

  constructor(private readonly now: () => number = Date.now) {}

  /** The refusals of `scope` held back since its last window when this one is to be logged, else `null`. */
  take(scope: string, key: string): number | null {
    const now = this.now()
    const current = this.windows.get(scope)
    const open = current !== undefined && now - current.startedAt < REFUSAL_LOG_WINDOW_MS
    const window: ScopeWindow = open ? current : { startedAt: now, keys: new Set(), suppressed: 0 }
    if (window.keys.has(key) || window.keys.size >= REFUSAL_LOG_KEYS_PER_SCOPE) {
      this.windows.set(scope, { ...window, suppressed: window.suppressed + 1 })
      return null
    }
    this.windows.set(scope, { ...window, keys: new Set([...window.keys, key]) })
    return open ? 0 : (current?.suppressed ?? 0)
  }
}
