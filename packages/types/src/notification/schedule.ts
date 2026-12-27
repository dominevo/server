/**
 * Schedule-window evaluation for the notification-rule vocabulary.
 *
 * Hoisted out of the notification-centre's rule engine when a SECOND
 * consumer appeared (the OSD manager gates an overlay on the same
 * `NcSchedule`). Addons never import each other, so the alternative was a
 * copy — and this repo has already recorded what a second copy of a
 * vocabulary costs (`condition-taxonomy.ts`): two implementations, free to
 * drift, with nothing that fails when they do.
 *
 * The stored shape (`windows[{days 0-6, startMinute, endMinute}]`, `timezone`,
 * `invert`) is unchanged; each window is read as a `TimeWindow` and judged by
 * the one evaluator, `judgeTimeWindow`.
 *
 * Pure: no clock of its own, `atMs` is always supplied by the caller.
 */
import type { NcSchedule, NcScheduleWindow } from '../capabilities/notification-rules.cap.js'
import { modeClauseMatches } from '../time/site-modes.js'
import { hostTimeZone, isWithinClockRange, weekdayKeysOf } from '../time/clock-range.js'
import {
  type TimeSite,
  isKnownTimeZone,
  localDateOf,
  occurrenceOn,
  zoneOnlySite,
} from '../time/time-spec.js'
import { isWithinTimeWindow } from '../time/time-window.js'

/** An absent or unknown IANA name reads the host zone. */
export function scheduleZone(timezone: string | undefined): string {
  return timezone !== undefined && isKnownTimeZone(timezone) ? timezone : hostTimeZone()
}

/**
 * A window with no listed day, or whose start equals its end, is EMPTY in this
 * vocabulary (it never matches); the shared model would read equal ends as a
 * whole day, so such a window is not handed to it.
 */
function isEmptyWindow(w: NcScheduleWindow): boolean {
  return w.days.length === 0 || w.startMinute === w.endMinute
}

const DAY_MS = 86_400_000

/**
 * Both ends of a `between` window must resolve on the dates the verdict reads
 * (yesterday, today, tomorrow); a null occurrence (polar day or night) sends the
 * window back to its clock minutes.
 */
function sunWindowResolves(w: NcScheduleWindow, atMs: number, site: TimeSite): boolean {
  if (w.between === undefined) return false
  for (const offset of [-1, 0, 1]) {
    const date = localDateOf(atMs + offset * DAY_MS, site.timeZone)
    if (occurrenceOn(w.between.from, date, site) === null) return false
    if (occurrenceOn(w.between.to, date, site) === null) return false
  }
  return true
}

function isWindowInside(
  w: NcScheduleWindow,
  atMs: number,
  zoneSite: TimeSite,
  sunSite: TimeSite | undefined,
): boolean {
  if (w.days.length === 0) return false
  if (w.between !== undefined && sunSite !== undefined && sunWindowResolves(w, atMs, sunSite)) {
    return isWithinTimeWindow({ days: weekdayKeysOf(w.days), between: w.between }, atMs, sunSite)
  }
  return !isEmptyWindow(w) && isWithinClockRange(w.days, w.startMinute, w.endMinute, atMs, zoneSite)
}

/**
 * Is the schedule active at `atMs`? No schedule = always active. Windows
 * are OR'd; a window with `startMinute > endMinute` crosses midnight (it
 * starts on a listed day and spills into the next). `invert` flips the
 * result (active OUTSIDE the windows).
 *
 * `site` (optional) lets a window that carries `between` resolve sun times; the
 * schedule's own timezone still places the wall clock. Without a site, or when
 * the sun does not cross that day, the window reads its clock minutes.
 *
 * Only a caller that passes `site` reads the sun times. The timelapse, state-summary and
 * target-settings windows do not: they read the clock fallback minutes (`startMinute` /
 * `endMinute`) of a window that carries `between`, never its sun times.
 */
export function isScheduleActive(
  schedule: NcSchedule | undefined,
  atMs: number,
  site?: TimeSite,
): boolean {
  if (schedule === undefined) return true
  const zone = scheduleZone(schedule.timezone)
  const zoneSite = zoneOnlySite(zone)
  const sunSite: TimeSite | undefined =
    site === undefined || site.zoneOnly === true
      ? undefined
      : { lat: site.lat, lon: site.lon, timeZone: zone }
  const inside = schedule.windows.some((w) => isWindowInside(w, atMs, zoneSite, sunSite))
  const windowsVerdict = schedule.invert === true ? !inside : inside
  if (schedule.modes === undefined) return windowsVerdict
  // The modes clause is ANDed after the windows and the invert. A reading nobody answered is not
  // a match (the caller says so: `scheduleNamesUnreadModes`).
  return windowsVerdict && modeClauseMatches(schedule.modes, site?.modes) === true
}

/** True when the schedule names a mode and the site carries no reading: the caller logs it (D49). */
export function scheduleNamesUnreadModes(
  schedule: NcSchedule | undefined,
  site: TimeSite | undefined,
): boolean {
  return schedule?.modes !== undefined && site?.modes === undefined
}
