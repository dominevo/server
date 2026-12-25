import {
  emptyLocationStatus,
  type IScopedLogger,
  type LocationStatus,
  type PersonalDeviceReportInput,
} from '@dominevo/types'
import type { PersonalReportOutcome, TrailOutcome } from '../personal-device-ports.js'
import { planLocationBatch } from '../personal-device-state.js'

/**
 * Refusals that say "not now", not "never": the newest stored point could not be read, or the
 * history has not learnt this device's type yet (a personal device always has a real one).
 */
const TEMPORARY_REFUSALS: ReadonlySet<string> = new Set(['unverifiable', 'not-a-real-device'])

/**
 * How long a history that cannot take the trail holds the live position back. Past it the phone
 * moves on the map without its trail: a position hours old is worse than a gap in the past.
 */
export const TRAIL_FAILURE_GRACE_MS: number = 3 * 60_000

/** One fix as the device history takes it. */
export interface TrailSample {
  readonly at: number
  readonly slice: Record<string, unknown>
}

/** What the device history answered to a trail. */
export interface TrailRecordResult {
  readonly accepted: number
  readonly refused: readonly { readonly reason: string; readonly count: number }[]
}

export interface LivePositionPorts {
  readonly deviceId: number
  readonly logger: IScopedLogger
  /** The live `location` slice. */
  read(): LocationStatus | undefined
  write(status: LocationStatus, now: number): void
  record(samples: readonly TrailSample[]): Promise<TrailRecordResult>
  /** Since when the device belongs to its present owner; null = always. Throws when it cannot be read. */
  ownerSince(): Promise<number | null>
  /** Forget the name of the Wi-Fi the phone reported before `since`. */
  dropNetworkNameBefore(since: number): void
  /** The history took a held trail, with no report to say so. */
  trailRecorded(): void
}

export type LocationsOutcome = Omit<PersonalReportOutcome, 'newReadings'>

/** The newest batch the history could not take, and since when it takes none. */
interface HeldTrail {
  readonly fixes: readonly LocationStatus[]
  readonly since: number
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const fixTime = (fixes: readonly LocationStatus[]): number =>
  fixes[fixes.length - 1]?.fixAt ?? Number.NEGATIVE_INFINITY

/**
 * Taken, or received by the hub, before `since`. Both clocks count: a phone clock ahead of the
 * hub's dates a fix after a change of owner that came later than the fix did.
 */
const isFromBefore = (status: LocationStatus, since: number): boolean =>
  status.fixAt === null || since > Math.min(status.fixAt, status.lastChangedAt)

/**
 * Where a phone is now, and how a report moves it.
 *
 * The trail goes to the device history FIRST, each fix at its own `fixAt`; then the live state
 * moves once, to the newest fix. In the other order the live change (stamped at report time)
 * would be the newest point of the series and the older fixes would be refused as out of order.
 * A history that cannot take the trail NOW stops the live position too: moved, it would make the
 * same fixes stale and the phone's next report could not bring them back (planning#1317). That
 * holds for {@link TRAIL_FAILURE_GRACE_MS}, also when no other report comes: the newest refused
 * batch is kept, tried once more at the bound, and then the position moves without it.
 *
 * The position belongs to the present owner (D1250): it never moves to a fix from before the
 * device was theirs, and {@link dropFormerOwner} empties one that is.
 */
export class LivePosition {
  /** Reports and the retry move the same slice: one at a time. */
  private lane: Promise<unknown> = Promise.resolve()
  private held: HeldTrail | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(private readonly ports: LivePositionPorts) {}

  apply(locations: PersonalDeviceReportInput['locations'], now: number): Promise<LocationsOutcome> {
    if (locations === undefined) {
      return Promise.resolve({
        trail: 'none',
        locationsIgnored: null,
        locationsApplied: 0,
        locationsSorted: false,
      })
    }
    return this.serial(async () => {
      const plan = planLocationBatch(locations, this.ports.read(), now)
      const trail = plan.applied.length === 0 ? 'none' : await this.deliver(plan.applied, now)
      return {
        trail,
        locationsIgnored:
          plan.stale + plan.future > 0 ? { stale: plan.stale, future: plan.future } : null,
        locationsApplied: trail === 'not-recorded' ? 0 : plan.applied.length,
        locationsSorted: plan.sorted,
      }
    })
  }

  /**
   * Empty the live position when its fix is from before the present owner, and forget the name of
   * the Wi-Fi the phone was on then. Not in the lane: a history that hangs must not keep a former
   * owner's place on the map.
   */
  async dropFormerOwner(): Promise<boolean> {
    let since: number | null
    try {
      since = await this.ports.ownerSince()
    } catch (err: unknown) {
      this.ports.logger.warn('personal device position not checked: the owner is not readable', {
        tags: { deviceId: this.ports.deviceId },
        meta: { error: errorText(err) },
      })
      return false
    }
    if (this.disposed || since === null) return false
    this.ports.dropNetworkNameBefore(since)
    const status = this.ports.read()
    if (status === undefined || status.fixAt === null || !isFromBefore(status, since)) return false
    this.forgetPosition()
    return true
  }

  dispose(): void {
    this.disposed = true
    this.release()
  }

  private forgetPosition(): void {
    const now = Date.now()
    this.ports.write(emptyLocationStatus(now), now)
    this.ports.logger.info("personal device position forgotten: it was a former owner's", {
      tags: { deviceId: this.ports.deviceId },
    })
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.lane.then(work, work)
    this.lane = mine.catch(() => undefined)
    return mine
  }

  /** Hands a batch to the history and moves the live position; past the bound it moves anyway. */
  private async deliver(fixes: readonly LocationStatus[], now: number): Promise<TrailOutcome> {
    const failingForMs = this.held === null ? 0 : now - this.held.since
    const trail = await this.recordTrail(fixes, now)
    const givesUp = failingForMs >= TRAIL_FAILURE_GRACE_MS
    if ((trail === 'not-recorded' && !givesUp) || !(await this.moveTo(fixes, now))) {
      this.hold(fixes, now)
      return 'not-recorded'
    }
    this.release()
    if (trail !== 'not-recorded') return trail
    this.ports.logger.warn(
      'personal device location trail is losing points: the history takes none, the live position moves without it',
      { tags: { deviceId: this.ports.deviceId }, meta: { failingForMs, fixes: fixes.length } },
    )
    return 'refused'
  }

  /**
   * False when it cannot be known whose the fix is. The owner is read last, right before the write:
   * a change of owner that comes later finds the new position in the slice and judges it.
   */
  private async moveTo(fixes: readonly LocationStatus[], now: number): Promise<boolean> {
    const newest = fixes[fixes.length - 1]
    if (newest === undefined) return true
    let since: number | null
    try {
      since = await this.ports.ownerSince()
    } catch (err: unknown) {
      this.ports.logger.warn('personal device position not moved: the owner is not readable', {
        tags: { deviceId: this.ports.deviceId },
        meta: { error: errorText(err) },
      })
      return false
    }
    if (this.disposed) return true
    if (since !== null && isFromBefore(newest, since)) {
      this.ports.logger.info(
        'personal device position not moved: the fix is from before the present owner',
        { tags: { deviceId: this.ports.deviceId }, meta: { fixes: fixes.length } },
      )
      return true
    }
    this.ports.write(newest, now)
    return true
  }

  /** Keeps the newest batch for the retry at the bound, counted from the first failure. */
  private hold(fixes: readonly LocationStatus[], now: number): void {
    if (this.disposed) return
    const before = this.held
    const newest = before !== null && fixTime(before.fixes) > fixTime(fixes) ? before.fixes : fixes
    const since = before?.since ?? now
    this.held = { fixes: newest, since }
    if (this.timer !== null) return
    const leftMs = since + TRAIL_FAILURE_GRACE_MS - now
    this.timer = setTimeout(
      () => {
        this.timer = null
        void this.serial(() => this.retryHeld())
      },
      leftMs > 0 ? leftMs : TRAIL_FAILURE_GRACE_MS,
    )
    this.timer.unref()
  }

  /** The count ends with the batch: a failure hours later is a new one, with its own bound. */
  private release(): void {
    this.held = null
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private async retryHeld(): Promise<void> {
    const { held } = this
    if (held === null || this.disposed) return
    if ((await this.deliver(held.fixes, Date.now())) === 'recorded') this.ports.trailRecorded()
  }

  private async recordTrail(fixes: readonly LocationStatus[], now: number): Promise<TrailOutcome> {
    const { deviceId, logger } = this.ports
    const samples = fixes.flatMap((fix) =>
      fix.fixAt === null ? [] : [{ at: fix.fixAt, slice: { ...fix, lastFetchedAt: now } }],
    )
    if (samples.length === 0) return 'none'
    try {
      const result = await this.ports.record(samples)
      if (result.refused.length > 0 || result.accepted < samples.length) {
        const byReason: Record<string, number> = {}
        for (const refusal of result.refused) {
          byReason[refusal.reason] = (byReason[refusal.reason] ?? 0) + refusal.count
        }
        logger.warn('personal device location trail refused by the history', {
          tags: { deviceId },
          meta: { sent: samples.length, accepted: result.accepted, refused: byReason },
        })
      }
      if (result.accepted > 0 || result.refused.length === 0) return 'recorded'
      return result.refused.some((refusal) => TEMPORARY_REFUSALS.has(refusal.reason))
        ? 'not-recorded'
        : 'refused'
    } catch (err: unknown) {
      logger.warn('personal device location trail not recorded in the history', {
        tags: { deviceId },
        meta: { fixes: samples.length, error: errorText(err) },
      })
      return 'not-recorded'
    }
  }
}
