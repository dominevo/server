/**
 * WHEN a state summary is sent (D647): the END of a window of the rule's
 * `NcSchedule` — the same meaning the fixed-time digest gives a window close.
 *
 * The closes are computed, not scanned (`scheduleTransitions` in `@dominevo/types`): a weekly rule
 * walked minute by minute cost ≈ 400 ms per 30 s tick. A time of the day is ONE instant of its day
 * (`passes: 'once'`), and one a clock change skips is not sent that day.
 *
 * Pure. The decision for one rule at one moment:
 *
 *  - `idle`   — no window has closed since the floor;
 *  - `send`   — the last close after the floor is owed; `late` when the tick is
 *               past it by more than a tick (a restart, a stalled loop);
 *  - `missed` — it closed longer ago than the grace: skipped, stamped and
 *               logged by the caller, never silent.
 *
 * A window is owed by its CLOSE, whenever it opened: a rule armed in the middle
 * of a window is sent at that window's close (review M1).
 */
import {
  isScheduleActive,
  modesOnlySite,
  scheduleTransitions,
  type NcSchedule,
  type ScheduleProbe,
  type TimeSite,
} from '@dominevo/types'
import type { ClosedWindow } from '../timelapse/window-bounds.js'

/** How long after its close a window may still be sent. */
export const NC_STATE_SUMMARY_GRACE_MS = 3 * 3_600_000

/** The widest look back: a weekly schedule closes at least once in eight days. */
export const NC_STATE_SUMMARY_MAX_LOOKBACK_MS = 8 * 86_400_000

/** A close found by the tick right after it is on time; later than this is `late`. */
const ON_TIME_MS = 2 * 60_000
const DAY_MS = 86_400_000

export type NcStateSummaryDecision =
  | { readonly kind: 'idle' }
  | { readonly kind: 'send'; readonly window: ClosedWindow; readonly late: boolean }
  | { readonly kind: 'missed'; readonly window: ClosedWindow }

export interface NcStateSummaryDecisionInput {
  readonly schedule: NcSchedule
  readonly nowMs: number
  /** No window closing at or before this is ever sent. */
  readonly floorMs: number
  readonly graceMs?: number
  /** `isScheduleActive` unless a spec counts the calls. */
  readonly probe?: ScheduleProbe
  /** The site whose season / holiday the schedule's `modes` clause reads (planning#1137). */
  readonly site?: TimeSite | undefined
}

/** The first window close after `afterMs`, within `horizonMs`, or `null`. */
export function nextStateSummaryClose(
  schedule: NcSchedule,
  afterMs: number,
  horizonMs: number = NC_STATE_SUMMARY_MAX_LOOKBACK_MS,
  probe?: ScheduleProbe,
  site?: TimeSite,
): number | null {
  return (
    scheduleTransitions({
      schedule,
      fromMs: afterMs,
      toMs: afterMs + horizonMs,
      kind: 'close',
      passes: 'once',
      probe: probeFor(probe, site),
    })[0] ?? null
  )
}

/** The probe a decision uses: the caller's, else `isScheduleActive` reading the site's modes. */
function probeFor(probe: ScheduleProbe | undefined, site: TimeSite | undefined): ScheduleProbe {
  if (probe !== undefined) return probe
  const modesSite = modesOnlySite(site)
  return (schedule, atMs) => isScheduleActive(schedule, atMs, modesSite)
}

export function decideStateSummary(input: NcStateSummaryDecisionInput): NcStateSummaryDecision {
  const probe = probeFor(input.probe, input.site)
  const from = Math.max(input.floorMs, input.nowMs - NC_STATE_SUMMARY_MAX_LOOKBACK_MS)
  const { schedule, nowMs } = input
  const once = { schedule, passes: 'once', probe } as const
  const closes = scheduleTransitions({ ...once, fromMs: from, toMs: nowMs, kind: 'close' })
  const endMs = closes.at(-1)
  if (endMs === undefined) return { kind: 'idle' }
  // Where the window opened: informational (the log line, the row's data) —
  // the latest opening in the day before the close, or the close itself when
  // the window is longer than that.
  const opens = scheduleTransitions({
    ...once,
    fromMs: endMs - DAY_MS,
    toMs: endMs,
    kind: 'open',
  })
  const window: ClosedWindow = { startMs: opens.at(-1) ?? endMs, endMs }
  const overdueMs = input.nowMs - endMs
  if (overdueMs > (input.graceMs ?? NC_STATE_SUMMARY_GRACE_MS)) return { kind: 'missed', window }
  return { kind: 'send', window, late: overdueMs > ON_TIME_MS }
}
