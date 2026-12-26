/** How many requests went out in a rolling window. In memory: a restart starts it again. */
export class RequestWindow {
  private times: readonly number[] = []

  constructor(
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  count(): number {
    const from = this.now() - this.windowMs
    this.times = this.times.filter((at) => at > from)
    return this.times.length
  }

  /** Takes one request when fewer than `limit` are in the window. */
  take(limit: number): boolean {
    if (this.count() >= limit) return false
    this.times = [...this.times, this.now()]
    return true
  }
}
