/**
 * How many notifications one addon may raise (planning#1504).
 *
 * Only a row that was newly queued counts: a duplicate or a refusal costs nothing. The counters
 * live in memory and are seeded from the stored rows, so a restart does not hand an addon a fresh
 * allowance. The numbers are a first proposal, not a measurement.
 *
 * The two ten-minute windows bound what LEAVES in a burst, so a row held for later (`notBefore`
 * ahead of the raise) is outside them: an addon that schedules a day of reminders in one pass is
 * not refused the eleventh. Such a row still counts in the day of its target and among the rows
 * waiting.
 *
 * A place is taken BEFORE the row is written ({@link NcRaiseLimits.count}) and given back when
 * the write did not queue it ({@link NcRaiseLimits.settle}), so two raises at once cannot both
 * take the last one.
 */

const MINUTE_MS = 60_000

/** Rows leaving at once that one addon may queue in {@link RAISE_WINDOW_MS}, over every target. */
export const RAISE_ADDON_WINDOW_MAX = 30
/** Rows leaving at once that one addon may queue for one target in {@link RAISE_WINDOW_MS}. */
export const RAISE_TARGET_WINDOW_MAX = 10
/** Rows one addon may queue for one target in {@link RAISE_DAY_MS}, held ones included. */
export const RAISE_TARGET_DAY_MAX = 60
/** Rows of one addon that may be waiting at once, held ones included. */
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
  /** The row was held for later when it was queued: it is outside the two windows. */
  readonly held?: boolean
}

/** One counted row of one target. */
interface CountedRow {
  readonly at: number
  readonly held: boolean
}

interface AddonCounters {
  /** The rows queued per target id, oldest first, within the last day. */
  readonly byTarget: Map<string, CountedRow[]>
  /** Rows counted whose store write has not ended: waiting rows the outbox does not hold yet. */
  storing: number
  /** When this addon was last reported over a limit: one report per window. */
  reportedAt: number | null
}

/** The queue times of the rows the windows judge: the ones that were not held. */
function leavingAt(rows: readonly CountedRow[], windowStart: number): number[] {
  return rows.filter((row) => !row.held && row.at > windowStart).map((row) => row.at)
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
    const byTarget = new Map<string, CountedRow[]>()
    for (const mark of marks) {
      if (mark.at <= now - RAISE_DAY_MS) continue
      const rows = byTarget.get(mark.targetId) ?? []
      rows.push({ at: mark.at, held: mark.held === true })
      byTarget.set(mark.targetId, rows)
    }
    for (const rows of byTarget.values()) rows.sort((a, b) => a.at - b.at)
    this.addons.set(addonId, { byTarget, storing: 0, reportedAt: null })
  }

  /**
   * May this addon queue one more row for this target now? `pending` = its rows still waiting in
   * the outbox; `held` = this row is held for later, so the two windows do not judge it.
   */
  check(
    addonId: string,
    targetId: string,
    now: number,
    pending: number,
    held = false,
  ): NcRaiseLimitVerdict {
    const counters = this.addons.get(addonId)
    if (counters === undefined) return ALLOWED
    this.prune(counters, now)
    const windowStart = now - RAISE_WINDOW_MS
    const ofTarget = counters.byTarget.get(targetId) ?? []
    const waiting = pending + counters.storing
    if (waiting >= RAISE_PENDING_MAX) {
      return {
        ok: false,
        limit: 'pending',
        retryAfterMs: RAISE_PENDING_RETRY_MS,
        count: waiting,
      }
    }
    const all = held
      ? []
      : [...counters.byTarget.values()].flatMap((rows) => leavingAt(rows, windowStart))
    all.sort((a, b) => a - b)
    const ofTargetWindow = held ? [] : leavingAt(ofTarget, windowStart)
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
        ofTarget[ofTarget.length - RAISE_TARGET_DAY_MAX]?.at,
        RAISE_DAY_MS,
        now,
        ofTarget.length,
      )
    }
    return ALLOWED
  }

  /**
   * Take the place of one row about to be written, before its write is awaited. Every call is
   * answered by one {@link settle} with the same addon, target and time.
   */
  count(addonId: string, targetId: string, now: number, held = false): void {
    const counters = this.addons.get(addonId) ?? {
      byTarget: new Map<string, CountedRow[]>(),
      storing: 0,
      reportedAt: null,
    }
    const rows = counters.byTarget.get(targetId) ?? []
    rows.push({ at: now, held })
    counters.byTarget.set(targetId, rows)
    counters.storing += 1
    this.addons.set(addonId, counters)
  }

  /**
   * The write of a counted row ended. `queued` = it is a new row, which keeps its place; a
   * duplicate or a failed write gives the place back.
   */
  settle(addonId: string, targetId: string, at: number, queued: boolean): void {
    const counters = this.addons.get(addonId)
    if (counters === undefined) return
    counters.storing = Math.max(0, counters.storing - 1)
    if (queued) return
    const rows = counters.byTarget.get(targetId)
    if (rows === undefined) return
    const index = rows.findLastIndex((row) => row.at === at)
    if (index >= 0) rows.splice(index, 1)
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
    for (const [targetId, rows] of counters.byTarget) {
      const kept = rows.filter((row) => row.at > dayStart)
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
