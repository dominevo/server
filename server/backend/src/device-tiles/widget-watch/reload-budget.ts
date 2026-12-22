/**
 * How often one phone's widgets may be told to reload. The system budgets these pushes without
 * publishing a number, and a push that is dropped costs the same as one that is delivered, so the
 * hub keeps its own ration per phone: a bucket that refills slowly, and a floor between two sends.
 *
 * Besides its own bucket a phone keeps one small share per device, so a device that changes every
 * few minutes can spend only its share and never the phone's whole ration.
 */
export interface ReloadBudgetLimits {
  /** Pushes a rested phone may take in a burst. */
  readonly capacity: number
  /** One push is given back every this many ms. */
  readonly refillMs: number
  /** No two pushes closer than this, whatever the bucket holds. */
  readonly minGapMs: number
  /** Pushes one device may cause on one phone in a burst. */
  readonly deviceCapacity: number
  /** One of a device's pushes is given back every this many ms. */
  readonly deviceRefillMs: number
}

export const DEFAULT_RELOAD_LIMITS: ReloadBudgetLimits = {
  capacity: 10,
  refillMs: 10 * 60_000,
  minGapMs: 20_000,
  deviceCapacity: 3,
  deviceRefillMs: 30 * 60_000,
}

/** The one bucket arithmetic, used by the phone and by each device share. */
class Bucket {
  private tokens: number
  private stamp: number

  constructor(
    private readonly capacity: number,
    private readonly refillMs: number,
    now: number,
  ) {
    this.tokens = capacity
    this.stamp = now
  }

  private refill(now: number): void {
    const gained = (now - this.stamp) / this.refillMs
    if (gained <= 0) return
    this.tokens = Math.min(this.capacity, this.tokens + gained)
    this.stamp = now
  }

  /** 0 when a token may be taken now, else the ms until one may. */
  waitMs(now: number): number {
    this.refill(now)
    return this.tokens >= 1 ? 0 : Math.ceil((1 - this.tokens) * this.refillMs)
  }

  take(now: number): void {
    this.refill(now)
    this.tokens = Math.max(0, this.tokens - 1)
  }

  give(): void {
    this.tokens = Math.min(this.capacity, this.tokens + 1)
  }

  isFull(now: number): boolean {
    this.refill(now)
    return this.tokens >= this.capacity
  }
}

/** Which devices a push was charged to, and which went along without a charge. */
export interface ReloadCharge {
  readonly charged: readonly number[]
  readonly rodeAlong: readonly number[]
}

export class ReloadBudget {
  private readonly phone: Bucket
  private shares: ReadonlyMap<number, Bucket> = new Map()
  private lastSendAt: number | null = null

  constructor(
    private readonly limits: ReloadBudgetLimits,
    now: number,
  ) {
    this.phone = new Bucket(limits.capacity, limits.refillMs, now)
  }

  private shareWait(deviceId: number, now: number): number {
    return this.shares.get(deviceId)?.waitMs(now) ?? 0
  }

  /**
   * 0 when a push may go now, else the ms until it may. A push needs the phone's bucket and gap
   * and at least one of `devices` with share left. An empty list applies only the phone's limits.
   */
  waitMs(now: number, devices: readonly number[]): number {
    const gap =
      this.lastSendAt === null ? 0 : Math.max(0, this.lastSendAt + this.limits.minGapMs - now)
    return Math.max(gap, this.phone.waitMs(now), this.shareWaitMs(now, devices))
  }

  /** The ms until one of `devices` has share left; 0 for an empty list. */
  shareWaitMs(now: number, devices: readonly number[]): number {
    return devices.length === 0 ? 0 : Math.min(...devices.map((id) => this.shareWait(id, now)))
  }

  /** A push goes: the phone pays, and each device with share left pays; the rest ride along. */
  spend(now: number, devices: readonly number[]): ReloadCharge {
    this.phone.take(now)
    this.lastSendAt = now
    const charged: number[] = []
    const rodeAlong: number[] = []
    const shares = new Map(this.shares)
    for (const id of devices) {
      const share =
        shares.get(id) ?? new Bucket(this.limits.deviceCapacity, this.limits.deviceRefillMs, now)
      if (share.waitMs(now) > 0) {
        rodeAlong.push(id)
        continue
      }
      share.take(now)
      shares.set(id, share)
      charged.push(id)
    }
    this.shares = shares
    return { charged, rodeAlong }
  }

  /** A push that did not leave gives the devices' shares back; the phone's token stays spent. */
  refundShares(charged: readonly number[]): void {
    for (const id of charged) this.shares.get(id)?.give()
  }

  /** A push the phone could not take gives its token back; see `refund`. */
  refundPhone(): void {
    this.phone.give()
  }

  /**
   * A push the phone could not take gives its charges back. The gap stays: it is measured from the
   * attempt, so a refused phone cannot be tried again in a tight loop.
   */
  refund(charged: readonly number[]): void {
    this.refundPhone()
    this.refundShares(charged)
  }

  /** Forgets the shares that are full again and that no entry of the phone watches. */
  forgetIdle(now: number, watched: ReadonlySet<number>): void {
    const kept = new Map<number, Bucket>()
    for (const [id, share] of this.shares) {
      if (watched.has(id) || !share.isFull(now)) kept.set(id, share)
    }
    this.shares = kept
  }

  /** Drops every device share (the phone is gone). */
  dropShares(): void {
    this.shares = new Map()
  }

  shareCount(): number {
    return this.shares.size
  }
}
