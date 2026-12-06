export type BuilderActivityKind = 'socket' | 'request'

export interface BuilderActivityOptions {
  readonly idleMs: number | (() => number)
  /** Called once the builder has had nothing open for the whole idle period. */
  readonly onIdle: () => void
}

/**
 * What keeps the builder alive (D1134): an open WebSocket (a compile, an upload, a log stream) or
 * a request in flight. The idle clock runs only while NOTHING is open, and restarts on every
 * release, so a long compile is never cut by the clock of a request that ended before it.
 */
export class BuilderActivity {
  private open = 0
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly options: BuilderActivityOptions) {}

  openCount(): number {
    return this.open
  }

  /** Mark one thing open; the returned release is idempotent. */
  begin(_kind: BuilderActivityKind): () => void {
    this.clear()
    this.open += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.open -= 1
      if (this.open === 0) this.arm()
    }
  }

  /** Start the idle clock now (the builder just started, or something just closed). */
  arm(): void {
    this.clear()
    if (this.open > 0) return
    const idleMs =
      typeof this.options.idleMs === 'function' ? this.options.idleMs() : this.options.idleMs
    this.timer = setTimeout(() => {
      this.timer = null
      if (this.open === 0) this.options.onIdle()
    }, idleMs)
    this.timer.unref()
  }

  stop(): void {
    this.clear()
  }

  private clear(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}
