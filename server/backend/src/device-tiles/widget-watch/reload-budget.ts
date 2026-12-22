/**
 * How often one phone's widgets may be told to reload. The system budgets these pushes without
 * publishing a number, and a push that is dropped costs the same as one that is delivered, so the
 * hub keeps its own ration per phone: a bucket that refills slowly, and a floor between two sends.
 */
export interface ReloadBudgetLimits {
  /** Pushes a rested phone may take in a burst. */
  readonly capacity: number
  /** One push is given back every this many ms. */
  readonly refillMs: number
  /** No two pushes closer than this, whatever the bucket holds. */
  readonly minGapMs: number
}

export const DEFAULT_RELOAD_LIMITS: ReloadBudgetLimits = {
  capacity: 10,
  refillMs: 10 * 60_000,
  minGapMs: 20_000,
}

export class ReloadBudget {
  private tokens: number
  private stamp: number
  private lastSendAt: number | null = null

  constructor(
    private readonly limits: ReloadBudgetLimits,
    now: number,
  ) {
    this.tokens = limits.capacity
    this.stamp = now
  }

  private refill(now: number): void {
    const gained = (now - this.stamp) / this.limits.refillMs
    if (gained <= 0) return
    this.tokens = Math.min(this.limits.capacity, this.tokens + gained)
    this.stamp = now
  }

  /** 0 when a push may go now, else the ms until it may. */
  waitMs(now: number): number {
    this.refill(now)
    const gap =
      this.lastSendAt === null ? 0 : Math.max(0, this.lastSendAt + this.limits.minGapMs - now)
    const bucket = this.tokens >= 1 ? 0 : Math.ceil((1 - this.tokens) * this.limits.refillMs)
    return Math.max(gap, bucket)
  }

  spend(now: number): void {
    this.refill(now)
    this.tokens = Math.max(0, this.tokens - 1)
    this.lastSendAt = now
  }

  /**
   * A push the phone could not take gives its token back. The gap stays: it is measured from the
   * attempt, so a refused phone cannot be tried again in a tight loop.
   */
  refund(): void {
    this.tokens = Math.min(this.limits.capacity, this.tokens + 1)
  }
}
