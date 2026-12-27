/**
 * Window BOUNDARIES of a notification schedule.
 *
 * `isScheduleActive` answers "am I inside?". A producer that runs once a window is over
 * (a timelapse, a digest) asks a different question: "which window just closed, and when
 * did it open?".
 *
 * The last close is computed (`schedule-transitions.ts`): a few instants a day are checked against
 * `isScheduleActive`, which stays the authority on what a window means. The next opening is still
 * scanned at minute resolution, the one the schedule is authored in, under an explicit lookahead:
 * only a status page asks for it.
 *
 * Pure: `nowMs` is always supplied by the caller.
 */
import type { NcSchedule } from '../capabilities/notification-rules.cap.js'
import { modesOnlySite } from '../time/site-modes.js'
import type { TimeSite } from '../time/time-spec.js'
import { isScheduleActive } from './schedule.js'
import { scheduleTransitions, type ScheduleTransitionsInput } from './schedule-transitions.js'

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

/** The grid of the forward scan: the schedule's own resolution. */
const WINDOW_SCAN_STEP_MS = MINUTE_MS

/** A window that has already closed, in absolute epoch ms. */
export interface ClosedWindow {
  readonly startMs: number
  readonly endMs: number
}

export interface FindClosedWindowInput {
  readonly schedule: NcSchedule
  readonly nowMs: number
  /** How far back the search may look. A close older than this is not reported. */
  readonly lookbackMs: number
  /**
   * How long before its close a window may have opened. Absent: it must have opened within
   * `lookbackMs` too, and a longer one is not reported.
   */
  readonly openLookbackMs?: number | undefined
  /** The site whose season / holiday a schedule's `modes` clause reads (planning#1137). */
  readonly site?: TimeSite | undefined
}

/**
 * The most recent window that had already CLOSED at `nowMs`.
 *
 * Standing INSIDE a window returns the PREVIOUS one — a scheduler that
 * answered "the one I am in" would render half a night and burn the guard on
 * it.
 *
 * @returns `null` when no close falls inside `lookbackMs`, when the schedule
 *   never closes (always active), OR when the close was found but its OPEN
 *   predates the floor of the search for it. The last case is null and not a clamped
 *   window on purpose: reporting the floor as the start ships a video
 *   that silently begins hours late.
 */
export function findLastClosedWindow(input: FindClosedWindowInput): ClosedWindow | null {
  const { schedule, nowMs, lookbackMs, openLookbackMs } = input
  const site = modesOnlySite(input.site)
  // The minute before a change must be in the lookback too, or the change was not seen.
  const floorMs = nowMs - lookbackMs + MINUTE_MS - 1
  const last = (
    kind: ScheduleTransitionsInput['kind'],
    fromMs: number,
    toMs: number,
  ): number | undefined =>
    scheduleTransitions({
      schedule,
      fromMs,
      toMs,
      kind,
      passes: 'every',
      probe: (asked, atMs) => isScheduleActive(asked, atMs, site),
    }).at(-1)
  const endMs = last('close', floorMs, nowMs)
  if (endMs === undefined) return null
  const openFloorMs = openLookbackMs === undefined ? floorMs : endMs - openLookbackMs
  // Most windows opened within a day: the further search is only for one that did not.
  const nearMs = Math.max(openFloorMs, endMs - DAY_MS)
  const startMs =
    last('open', nearMs, endMs - MINUTE_MS) ?? last('open', openFloorMs, endMs - MINUTE_MS)
  return startMs === undefined ? null : { startMs, endMs }
}

export interface FindNextWindowInput {
  readonly schedule: NcSchedule
  readonly nowMs: number
  /** How far ahead the scan may look. Absent openings beyond it are not
   *  reported — a schedule with one yearly window is not worth a year of scan. */
  readonly lookaheadMs: number
  readonly stepMs?: number
  readonly site?: TimeSite | undefined
}

/**
 * The next window that will OPEN after `nowMs`, and when it closes.
 *
 * The forward twin of {@link findLastClosedWindow}, and the answer to the only
 * question an operator has about a timelapse rule that produced nothing yet:
 * "when is it going to run?". Standing INSIDE a window reports the NEXT one,
 * not the current one — the current one's boundaries are already answerable
 * from the last close, and reporting "next: now" would read as a render that is
 * owed.
 *
 * Derived by scanning `isScheduleActive`: that function is the authority on what a window means (midnight crossing,
 * `invert`, IANA timezone), and a second implementation of it is drift this
 * repo has already paid for.
 *
 * @returns `null` for an always-active schedule (it never opens — it never
 *   closed either), and for one with no opening inside the lookahead. A window
 *   whose CLOSE falls beyond the horizon is reported with `endMs: null`: the
 *   opening is the fact the operator asked for, and clamping the close to the
 *   scan floor would report a window that ends when the scan gave up.
 */
export function findNextWindowOpen(
  input: FindNextWindowInput,
): { readonly startMs: number; readonly endMs: number | null } | null {
  const step = Math.max(1000, input.stepMs ?? WINDOW_SCAN_STEP_MS)
  const from = Math.floor(input.nowMs / step) * step
  const ceiling = input.nowMs + input.lookaheadMs
  const active = (t: number): boolean =>
    isScheduleActive(input.schedule, t, modesOnlySite(input.site))

  let startMs: number | null = null
  for (let t = from; t + step <= ceiling; t += step) {
    if (!active(t) && active(t + step)) {
      startMs = t + step
      break
    }
  }
  if (startMs === null) return null
  for (let t = startMs; t + step <= ceiling; t += step) {
    if (!active(t + step)) return { startMs, endMs: t + step }
  }
  return { startMs, endMs: null }
}
