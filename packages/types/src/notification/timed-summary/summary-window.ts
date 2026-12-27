/**
 * Which window of a schedule a timed summary is about, over a clock change too.
 *
 * `findLastClosedWindow` reads the wall clock, so a window inside the hour that is repeated closes
 * twice, and one inside the hour that is skipped never does. A summary is one message per window:
 * the second pass is the window that was already there, and a skipped window closes at the moment
 * the clock jumped. A window that is only partly inside the repeated hour closes when it first ends.
 *
 * The lookback is about when a window CLOSED: how long it was open does not matter.
 */
import { zoneOffsetMs } from '../../time/time-spec.js'
import {
  findLastClosedWindow,
  type ClosedWindow,
  type FindClosedWindowInput,
} from '../closed-window.js'
import { zoneOffsetsIn } from '../schedule-transitions.js'
import { scheduleZone } from '../schedule.js'

const MINUTE_MS = 60_000
/** Wider than any clock change. */
const CHANGE_MARGIN_MS = 4 * 3_600_000
/** A schedule repeats every week, so no window is longer than that and a clock change. */
const OPEN_SEARCH_MS = 8 * 24 * 3_600_000

export type SummaryWindowInput = Omit<FindClosedWindowInput, 'openLookbackMs'>

interface ClockChange {
  /** The first instant of the new offset. */
  readonly atMs: number
  /** Positive: the clock skipped this much. Negative: it repeated it. */
  readonly byMs: number
}

/** The last clock change of the range. */
function clockChangeIn(zone: string, fromMs: number, toMs: number): ClockChange | null {
  const atMs = zoneOffsetsIn(zone, fromMs, toMs).changes.at(-1)
  if (atMs === undefined) return null
  return { atMs, byMs: zoneOffsetMs(atMs, zone) - zoneOffsetMs(atMs - MINUTE_MS, zone) }
}

/** The window that lies wholly in the skipped time, as one that closes at the jump. */
function skippedWindow(
  input: FindClosedWindowInput,
  zone: string,
  change: ClockChange,
): ClosedWindow | null {
  const gapStart = change.atMs + zoneOffsetMs(change.atMs - MINUTE_MS, zone)
  const gapEnd = gapStart + change.byMs
  // Times that no instant has: the schedule is asked about them on a clock that has them.
  const inGap = findLastClosedWindow({
    ...input,
    schedule: { ...input.schedule, timezone: 'UTC' },
    nowMs: gapEnd,
    lookbackMs: change.byMs + 2 * MINUTE_MS,
  })
  if (inGap === null || inGap.startMs < gapStart) return null
  return { startMs: change.atMs - MINUTE_MS, endMs: change.atMs }
}

/** For a window of the second pass of the repeated time, the last window of the first pass. */
function firstPassOf(
  input: FindClosedWindowInput,
  zone: string,
  change: ClockChange,
  found: ClosedWindow,
): ClosedWindow {
  const repeatedMs = -change.byMs
  if (found.endMs <= change.atMs || found.startMs >= change.atMs + repeatedMs) return found
  const wall = (atMs: number): number => atMs + zoneOffsetMs(atMs, zone)
  let lastOfFirstPass: ClosedWindow | null = null
  let earlier: ClosedWindow | null = found
  while (earlier !== null && earlier.endMs > change.atMs - repeatedMs) {
    if (earlier.endMs <= change.atMs) {
      lastOfFirstPass ??= earlier
      const same =
        wall(earlier.startMs) === wall(found.startMs) || wall(earlier.endMs) === wall(found.endMs)
      if (same) return lastOfFirstPass
    }
    earlier = findLastClosedWindow({
      ...input,
      nowMs: earlier.startMs,
      lookbackMs: input.lookbackMs + CHANGE_MARGIN_MS,
    })
  }
  return found
}

/** The last window that closed within the lookback, each of them once over a clock change. */
export function lastSummaryWindow(asked: SummaryWindowInput): ClosedWindow | null {
  const input: FindClosedWindowInput = { ...asked, openLookbackMs: OPEN_SEARCH_MS }
  const { nowMs, lookbackMs } = input
  const found = findLastClosedWindow(input)
  const zone = scheduleZone(input.schedule.timezone)
  const change = clockChangeIn(zone, nowMs - lookbackMs - CHANGE_MARGIN_MS, nowMs)
  if (change === null) return found
  if (change.byMs < 0) {
    const window = found === null ? null : firstPassOf(input, zone, change, found)
    return window === null || nowMs - window.endMs > lookbackMs ? null : window
  }
  if (nowMs - change.atMs > lookbackMs || (found !== null && found.endMs >= change.atMs)) {
    return found
  }
  return skippedWindow(input, zone, change) ?? found
}
