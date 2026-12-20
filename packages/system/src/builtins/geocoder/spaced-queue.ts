/**
 * One serial lane with a minimum gap between two task STARTS. The public geocoding service allows
 * one request per second, and the hub is its only client, so every upstream request of the
 * provider goes through one of these. `now` and `sleep` are injected so a spec runs on a fake
 * clock.
 */
export interface SpacedQueueDeps {
  readonly minSpacingMs: number
  /** Tasks allowed to wait or run at once; one more is refused with {@link QueueFullError}. */
  readonly maxPending: number
  readonly now: () => number
  readonly sleep: (ms: number) => Promise<void>
}

/** The lane is full: the task was not queued. The typed reason `busy`. */
export class QueueFullError extends Error {
  readonly reason = 'busy'
  constructor(readonly pending: number) {
    super(`geocoder lane busy (${String(pending)} pending)`)
    this.name = 'QueueFullError'
  }
}

export class SpacedQueue {
  private pending = 0
  private tail: Promise<unknown> = Promise.resolve()
  /** The earliest moment the next task may start. */
  private nextStartAt = 0

  constructor(private readonly deps: SpacedQueueDeps) {}

  /** Push the next start back, for a service that said "slow down" (`Retry-After`). */
  holdFor(ms: number): void {
    this.nextStartAt = Math.max(this.nextStartAt, this.deps.now() + ms)
  }

  /** Run `task` after every earlier task finished and the spacing has passed. */
  run<T>(task: () => Promise<T>): Promise<T> {
    if (this.pending >= this.deps.maxPending) return Promise.reject(new QueueFullError(this.pending))
    this.pending += 1
    const result = this.tail.then(async () => {
      const wait = this.nextStartAt - this.deps.now()
      if (wait > 0) await this.deps.sleep(wait)
      this.nextStartAt = this.deps.now() + this.deps.minSpacingMs
      return task()
    })
    // A rejected task must not break the lane for the next one.
    this.tail = result.then(
      () => undefined,
      () => undefined,
    )
    void this.tail.then(() => {
      this.pending -= 1
    })
    return result
  }
}
