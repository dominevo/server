/**
 * SITE MODES — the season (summer or winter) and the holiday flag, kept at
 * system level beside the day/night phase (planning#1137). One authority per
 * cluster decides each; every time window reads them as an optional `modes`
 * clause ({@link ModeClauseSchema}).
 *
 * Each mode has a SOURCE:
 *  - `manual`   — the operator's value, as is;
 *  - `schedule` — the season from two MM-DD dates (summer starts, winter
 *    starts), the holiday from a list of inclusive date ranges.
 *
 * A manual OVERRIDE may be set over a schedule. It holds until the NEXT
 * schedule boundary after it was set (the local date a season starts, a holiday
 * range opens or its day after the last day begins), then the schedule answers
 * again. The override is kept in the settings row and judged by date, so no
 * timer has to expire it and a missed re-check cannot leave it stuck.
 *
 * Holiday is only a flag: nothing is gated on it unless a consumer names it in
 * its own `modes` clause.
 *
 * Pure: the clock and the zone are supplied by the caller.
 */
import { z } from 'zod'
import { type TimeSite, localDateOf, occurrenceOn } from './time-spec.js'

export const SeasonSchema = z.enum(['summer', 'winter'])
export type Season = z.infer<typeof SeasonSchema>

const DAYS_IN_MONTH: readonly number[] = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const MONTH_DAY = /^(\d{2})-(\d{2})$/
const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function isMonthDay(value: string): boolean {
  const match = MONTH_DAY.exec(value)
  if (match === null) return false
  const month = Number(match[1])
  const day = Number(match[2])
  const max = DAYS_IN_MONTH[month - 1]
  return max !== undefined && day >= 1 && day <= max
}

function isLocalDate(value: string): boolean {
  const match = LOCAL_DATE.exec(value)
  if (match === null) return false
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return date.toISOString().slice(0, 10) === value
}

/** A recurring calendar day, `MM-DD` (`02-29` is allowed: it falls on leap years only). */
export const MonthDaySchema = z.string().refine(isMonthDay, 'a day of the year as MM-DD')
/** One local calendar date, `YYYY-MM-DD`. */
export const LocalDateSchema = z.string().refine(isLocalDate, 'a calendar date as YYYY-MM-DD')

/** The clause every window can carry: ANDed after the window (and after an invert). At least one key. */
export const ModeClauseSchema = z
  .object({ season: SeasonSchema.optional(), holiday: z.boolean().optional() })
  .refine((c) => c.season !== undefined || c.holiday !== undefined, {
    message: 'a modes clause names a season, a holiday flag, or both',
  })
export type ModeClause = z.infer<typeof ModeClauseSchema>

/** A manual value set over a schedule, and when (epoch ms; the service stamps it). */
const overrideOf = <V extends z.ZodType>(value: V) =>
  z.object({ value, since: z.number() }).optional()

export const SeasonSettingsSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('manual'), value: SeasonSchema }),
  z
    .object({
      source: z.literal('schedule'),
      summerStarts: MonthDaySchema,
      winterStarts: MonthDaySchema,
      override: overrideOf(SeasonSchema),
    })
    .refine((s) => s.summerStarts !== s.winterStarts, {
      message: 'summer and winter cannot start on the same day',
    }),
])
export type SeasonSettings = z.infer<typeof SeasonSettingsSchema>

/** An inclusive date range: `from` and `to` are both holiday days. */
export const HolidayRangeSchema = z
  .object({ from: LocalDateSchema, to: LocalDateSchema })
  .refine((r) => r.from <= r.to, { message: 'a holiday range ends on or after its first day' })
export type HolidayRange = z.infer<typeof HolidayRangeSchema>

export const HolidaySettingsSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('manual'), value: z.boolean() }),
  z.object({
    source: z.literal('schedule'),
    ranges: z.array(HolidayRangeSchema).max(200),
    override: overrideOf(z.boolean()),
  }),
])
export type HolidaySettings = z.infer<typeof HolidaySettingsSchema>

export const SiteModesSettingsSchema = z.object({
  season: SeasonSettingsSchema,
  holiday: HolidaySettingsSchema,
})
export type SiteModesSettings = z.infer<typeof SiteModesSettingsSchema>

/** No schedule, no holiday: what every install did before modes existed. */
export const DEFAULT_SITE_MODES_SETTINGS: SiteModesSettings = {
  season: { source: 'manual', value: 'summer' },
  holiday: { source: 'manual', value: false },
}

/** What decided a mode's value right now. */
export const ModeSourceSchema = z.enum(['manual', 'schedule', 'override'])
export type ModeSource = z.infer<typeof ModeSourceSchema>

/** The modes in force. This is what a {@link TimeSite} carries. */
export const SiteModesReadingSchema = z.object({
  season: SeasonSchema,
  holiday: z.boolean(),
  /**
   * The next instant a schedule or an override boundary can change a value (the start of a local
   * day), epoch ms; null when nothing is scheduled. A manual change is not predicted: it is
   * announced by the `site-modes.changed` event.
   */
  nextChangeAtMs: z.number().nullable(),
})
export type SiteModesReading = z.infer<typeof SiteModesReadingSchema>

export const SiteModesStatusSchema = z.object({
  modes: SiteModesReadingSchema,
  sources: z.object({ season: ModeSourceSchema, holiday: ModeSourceSchema }),
  /** What the operator configured, overrides included. */
  configured: SiteModesSettingsSchema,
  /** When this answer was judged, epoch ms. */
  checkedAt: z.number(),
})
export type SiteModesStatus = z.infer<typeof SiteModesStatusSchema>

/**
 * How often a consumer reads the modes again, whatever it has heard (D8: events may drop). The
 * day boundary is known in advance, but a manual change is not.
 */
export const SITE_MODES_RECHECK_MS = 5 * 60_000

// ── dates ───────────────────────────────────────────────────────────────────

function shiftDate(localDate: string, days: number): string {
  const [y, m, d] = localDate.split('-').map(Number)
  return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + days)).toISOString().slice(0, 10)
}

/** A schedule never looks further than four years (a `02-29` boundary) for its next boundary. */
const BOUNDARY_SEARCH_DAYS = 1462

/** The first local date AFTER `afterDate` whose `MM-DD` is one of `monthDays`, or null. */
function nextMonthDayAfter(afterDate: string, monthDays: readonly string[]): string | null {
  for (let i = 1; i <= BOUNDARY_SEARCH_DAYS; i += 1) {
    const date = shiftDate(afterDate, i)
    if (monthDays.includes(date.slice(5))) return date
  }
  return null
}

function nextHolidayBoundaryAfter(
  afterDate: string,
  ranges: readonly HolidayRange[],
): string | null {
  let best: string | null = null
  for (const range of ranges) {
    for (const date of [range.from, shiftDate(range.to, 1)]) {
      if (date > afterDate && (best === null || date < best)) best = date
    }
  }
  return best
}

// ── the schedules ───────────────────────────────────────────────────────────

type ScheduledSeason = Extract<SeasonSettings, { source: 'schedule' }>

/** The season a schedule gives on `localDate`. Summer runs from its start date up to the winter start. */
export function seasonOnDate(schedule: ScheduledSeason, localDate: string): Season {
  const day = localDate.slice(5)
  const { summerStarts: s, winterStarts: w } = schedule
  const summer = s < w ? day >= s && day < w : day >= s || day < w
  return summer ? 'summer' : 'winter'
}

/** Is `localDate` inside any of the holiday ranges (both ends included). */
export function holidayOnDate(ranges: readonly HolidayRange[], localDate: string): boolean {
  return ranges.some((r) => r.from <= localDate && localDate <= r.to)
}

interface Resolved<V> {
  readonly value: V
  readonly source: ModeSource
  /** The first local date after today whose boundary can change the value; null when none. */
  readonly nextBoundary: string | null
}

/** A manual override still holds while no schedule boundary has passed since it was set. */
function overrideHolds(
  override: { readonly since: number } | undefined,
  boundaryAfterSince: (sinceDate: string) => string | null,
  today: string,
  timeZone: string,
): boolean {
  if (override === undefined) return false
  const boundary = boundaryAfterSince(localDateOf(override.since, timeZone))
  return boundary === null || today < boundary
}

function resolveSeason(
  settings: SeasonSettings,
  today: string,
  timeZone: string,
): Resolved<Season> {
  if (settings.source === 'manual') {
    return { value: settings.value, source: 'manual', nextBoundary: null }
  }
  const days = [settings.summerStarts, settings.winterStarts]
  const nextBoundary = nextMonthDayAfter(today, days)
  const override = settings.override
  if (
    override !== undefined &&
    overrideHolds(override, (since) => nextMonthDayAfter(since, days), today, timeZone)
  ) {
    return { value: override.value, source: 'override', nextBoundary }
  }
  return { value: seasonOnDate(settings, today), source: 'schedule', nextBoundary }
}

function resolveHoliday(
  settings: HolidaySettings,
  today: string,
  timeZone: string,
): Resolved<boolean> {
  if (settings.source === 'manual') {
    return { value: settings.value, source: 'manual', nextBoundary: null }
  }
  const nextBoundary = nextHolidayBoundaryAfter(today, settings.ranges)
  const override = settings.override
  if (
    override !== undefined &&
    overrideHolds(
      override,
      (since) => nextHolidayBoundaryAfter(since, settings.ranges),
      today,
      timeZone,
    )
  ) {
    return { value: override.value, source: 'override', nextBoundary }
  }
  return { value: holidayOnDate(settings.ranges, today), source: 'schedule', nextBoundary }
}

/** The start of local day `localDate` as an instant. */
function startOfLocalDay(localDate: string, timeZone: string): number | null {
  const site: TimeSite = { lat: 0, lon: 0, timeZone, zoneOnly: true }
  return occurrenceOn({ kind: 'clock', hh: 0, mm: 0 }, localDate, site)
}

/** Judge the modes NOW, in the site's zone. */
export function resolveSiteModes(
  settings: SiteModesSettings,
  nowMs: number,
  timeZone: string,
): SiteModesStatus {
  const today = localDateOf(nowMs, timeZone)
  const season = resolveSeason(settings.season, today, timeZone)
  const holiday = resolveHoliday(settings.holiday, today, timeZone)
  const boundaries = [season.nextBoundary, holiday.nextBoundary]
    .filter((d): d is string => d !== null)
    .map((d) => startOfLocalDay(d, timeZone))
    .filter((t): t is number => t !== null && t > nowMs)
  return {
    modes: {
      season: season.value,
      holiday: holiday.value,
      nextChangeAtMs: boundaries.length === 0 ? null : Math.min(...boundaries),
    },
    sources: { season: season.source, holiday: holiday.source },
    configured: settings,
    checkedAt: nowMs,
  }
}

/** Do two readings say the same thing about the values (the next boundary is not a value). */
export function sameSiteModes(a: SiteModesReading | null, b: SiteModesReading | null): boolean {
  if (a === null || b === null) return a === b
  return a.season === b.season && a.holiday === b.holiday
}

// ── the clause ──────────────────────────────────────────────────────────────

/**
 * Does the site satisfy the clause. `null` when the site carries no reading: a window that names a
 * mode nobody answered is not active, and the caller says so (D49) — it is never guessed.
 */
export function modeClauseMatches(
  clause: ModeClause,
  modes: SiteModesReading | undefined,
): boolean | null {
  if (modes === undefined) return null
  if (clause.season !== undefined && modes.season !== clause.season) return false
  if (clause.holiday !== undefined && modes.holiday !== clause.holiday) return false
  return true
}

/** The site with the authority's modes attached; a missing answer leaves the site as it was. */
export function siteWithModes(
  site: TimeSite,
  status: { readonly modes: SiteModesReading } | null,
): TimeSite {
  return status === null ? site : { ...site, modes: status.modes }
}

/**
 * The site reduced to its modes (sun times never read), or undefined when it carries none: for a
 * window that reads clock minutes by design (timelapse, summary, state-summary, target schedules)
 * yet must still honour a schedule's season or holiday clause.
 */
export function modesOnlySite(site: TimeSite | undefined): TimeSite | undefined {
  return site?.modes === undefined ? undefined : siteOfModes(site.modes, site.timeZone)
}

/**
 * A site that carries ONLY the modes: for a caller that judges a schedule by its own zone and needs
 * no location (the group notifier member). Its sun times are never read (`zoneOnly`).
 */
export function siteOfModes(modes: SiteModesReading, timeZone: string): TimeSite {
  return { lat: 0, lon: 0, timeZone, zoneOnly: true, modes }
}
