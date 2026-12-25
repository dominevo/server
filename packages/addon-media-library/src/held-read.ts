interface Held<T> {
  readonly version: number
  readonly readAt: number
  readonly value: T
}

export interface HeldReadDeps<T> {
  /** Moves with every write of what `read` reads. */
  readonly version: () => number
  readonly read: () => Promise<T>
  readonly now: () => number
  /**
   * How long an answer serves when no write was seen. A write that timed out here can still land in
   * the store later, with nothing left to announce it: this bounds how long it goes unnoticed.
   */
  readonly maxAgeMs: number
}

/**
 * A read whose answer is asked for far more often than it changes: kept in memory until its source is
 * written or it is too old, and shared by callers that arrive while it runs. A read that fails throws
 * to all of them and is not kept, so "could not be read" never looks like an old answer or an empty one.
 */
export class HeldRead<T> {
  private held: Held<T> | null = null
  private reading: { readonly version: number; readonly value: Promise<T> } | null = null

  constructor(private readonly deps: HeldReadDeps<T>) {}

  async current(): Promise<T> {
    const { deps } = this
    const version = deps.version()
    const readAt = deps.now()
    const { held } = this
    if (held?.version === version && readAt - held.readAt < deps.maxAgeMs) return held.value
    if (this.reading?.version === version) return this.reading.value
    const reading = { version, value: deps.read() }
    this.reading = reading
    try {
      const value = await reading.value
      // Written while it was read: it serves this caller and is not kept.
      if (deps.version() === version) this.held = { version, readAt, value }
      return value
    } finally {
      if (this.reading === reading) this.reading = null
    }
  }
}
