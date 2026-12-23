/**
 * How many notifications one addon may raise (planning#1504).
 *
 * Only a row that was newly queued counts: a duplicate or a refusal costs nothing. The counters
 * live in memory and are seeded from the stored rows, so a restart does not hand an addon a fresh
 * allowance. The numbers are a first proposal, not a measurement.
 */

const MINUTE_MS = 60_000

/** Rows one addon may queue in {@link RAISE_WINDOW_MS}, over every target. */
export const RAISE_ADDON_WINDOW_MAX = 30
/** Rows one addon may queue for one target in {@link RAISE_WINDOW_MS}. */
export const RAISE_TARGET_WINDOW_MAX = 10
/** Rows one addon may queue for one target in {@link RAISE_DAY_MS}. */
export const RAISE_TARGET_DAY_MAX = 60
/** Rows of one addon that may be waiting at once. */
export const RAISE_PENDING_MAX = 200
export const RAISE_WINDOW_MS = 10 * MINUTE_MS
export const RAISE_DAY_MS = 24 * 60 * MINUTE_MS
/** What a caller over the waiting cap is told to wait: nothing says when a row will leave. */
export const RAISE_PENDING_RETRY_MS = MINUTE_MS

export type NcRaiseLimitName = 'addon-window' | 'target-window' | 'target-day' | 'pending'

export type NcRaiseLimitVerdict =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly limit: NcRaiseLimitName
      readonly retryAfterMs: number
      /** How many rows the addon queued in the window, for the log line. */
      readonly count: number
    }

/** One row an addon queued: what a counter is seeded from. */
export interface NcRaisedMark {
  readonly targetId: string
  readonly at: number
}

interface AddonCounters {
  /** Queue times per target id, oldest first, within the last day. */
  readonly byTarget: Map<string, number[]>
  /** When this addon was last reported over a limit: one report per window. */
  reportedAt: number | null
}

const ALLOWED: NcRaiseLimitVerdict = { ok: true }

export class NcRaiseLimits {
  private readonly addons = new Map<string, AddonCounters>()

  /** Whether the counters of this addon were seeded from the stored rows. */
  isSeeded(addonId: string): boolean {
    return this.addons.has(addonId)
  }

  /** Replace the counters of one addon with the rows it queued in the last day. */
  seed(addonId: string, marks: readonly NcRaisedMark[], now: number): void {
    const byTarget = new Map<string, number[]>()
    for (const mark of marks) {
      if (mark.at <= now - RAISE_DAY_MS) continue
      const times = byTarget.get(mark.targetId) ?? []
      times.push(mark.at)
      byTarget.set(mark.targetId, times)
    }
    for (const times of byTarget.values()) times.sort((a, b) => a - b)
    this.addons.set(addonId, { byTarget, reportedAt: null })
  }

  /** May this addon queue one more row for this target now? `pending` = its rows still waiting. */
  check(addonId: string, targetId: string, now: number, pending: number): NcRaiseLimitVerdict {
    const counters = this.addons.get(addonId)
    if (counters === undefined) return ALLOWED
    this.prune(counters, now)
    const windowStart = now - RAISE_WINDOW_MS
    const all = [...counters.byTarget.values()].flat().filter((at) => at > windowStart)
    all.sort((a, b) => a - b)
    const ofTarget = counters.byTarget.get(targetId) ?? []
    const ofTargetWindow = ofTarget.filter((at) => at > windowStart)
    if (pending >= RAISE_PENDING_MAX) {
      return {
        ok: false,
        limit: 'pending',
        retryAfterMs: RAISE_PENDING_RETRY_MS,
        count: pending,
      }
    }
    if (all.length >= RAISE_ADDON_WINDOW_MAX) {
      return refusal(
        'addon-window',
        all[all.length - RAISE_ADDON_WINDOW_MAX],
        RAISE_WINDOW_MS,
        now,
        all.length,
      )
    }
    if (ofTargetWindow.length >= RAISE_TARGET_WINDOW_MAX) {
      return refusal(
        'target-window',
        ofTargetWindow[ofTargetWindow.length - RAISE_TARGET_WINDOW_MAX],
        RAISE_WINDOW_MS,
        now,
        ofTargetWindow.length,
      )
    }
    if (ofTarget.length >= RAISE_TARGET_DAY_MAX) {
      return refusal(
        'target-day',
        ofTarget[ofTarget.length - RAISE_TARGET_DAY_MAX],
        RAISE_DAY_MS,
        now,
        ofTarget.length,
      )
    }
    return ALLOWED
  }

  /** Count one newly queued row. */
  count(addonId: string, targetId: string, now: number): void {
    const counters = this.addons.get(addonId) ?? { byTarget: new Map(), reportedAt: null }
    const times = counters.byTarget.get(targetId) ?? []
    times.push(now)
    counters.byTarget.set(targetId, times)
    this.addons.set(addonId, counters)
  }

  /**
   * Whether this refusal is the one to report: the first of its window. Every later refusal in
   * the same window is answered to the caller and reported to nobody.
   */
  shouldReport(addonId: string, now: number): boolean {
    const counters = this.addons.get(addonId)
    if (counters === undefined) return true
    if (counters.reportedAt !== null && now - counters.reportedAt < RAISE_WINDOW_MS) return false
    counters.reportedAt = now
    return true
  }

  private prune(counters: AddonCounters, now: number): void {
    const dayStart = now - RAISE_DAY_MS
    for (const [targetId, times] of counters.byTarget) {
      const kept = times.filter((at) => at > dayStart)
      if (kept.length === 0) counters.byTarget.delete(targetId)
      else counters.byTarget.set(targetId, kept)
    }
  }
}

/** The refusal of a full window: the caller may try again once the row that filled it leaves it. */
function refusal(
  limit: NcRaiseLimitName,
  oldestCounted: number | undefined,
  windowMs: number,
  now: number,
  count: number,
): NcRaiseLimitVerdict {
  const freesAt = (oldestCounted ?? now) + windowMs
  return { ok: false, limit, retryAfterMs: Math.max(1, freesAt - now), count }
}
