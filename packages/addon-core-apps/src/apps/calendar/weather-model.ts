/**
 * weather-model — the weather's decisions without React: which dates a month asks, the hours of one day, what "now" is,
 * how old a forecast is by now and why, and the next rain as a fact to put in words.
 */
import { dateFormat } from './calendar-format.js'
import type {
  WeatherCondition,
  WeatherDay,
  WeatherFailureReason,
  WeatherForecastAnswer,
  WeatherHour,
  WeatherNextPrecipitation,
  WeatherReady,
} from './weather-types.js'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** The most the hub answers: 16 days, and the hours of 16 days with a clock change in them. */
const MAX_DAYS = 16
const MAX_HOURS = MAX_DAYS * 24 + 1
/** A reading older than this is not "now". */
const READING_HOLDS_MS = 2 * HOUR_MS

/** A forecast of this age is no longer believed (`WEATHER_BELIEVED_MS`): the hub says so in its answer, and here an answer reaches it by itself. */
export const BELIEVED_MS = 6 * HOUR_MS
/** The longest name of a place the hub keeps (`WEATHER_PLACE_NAME_MAX_LENGTH`). */
export const PLACE_NAME_MAX = 80

const two = (value: number): string => String(value).padStart(2, '0')

/** The calendar date of a day of the grid (this device's midnight): `2026-12-14`. */
export function dateOfDay(dayMs: number): string {
  const day = new Date(dayMs)
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`
}

/** The calendar date an instant falls on at a place. */
export function dateInZone(ms: number, timeZone: string): string {
  const parts = dateFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(ms)
  const part = (type: string): string => parts.find((entry) => entry.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** The zone of the place. The hub reads the home in its own zone, so a forecast without one does not happen; the phone's is then the best guess. */
export function zoneOf({ place }: Pick<WeatherReady, 'place'>): string {
  return place.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
}

/** The moment a forecast is looked at, on the clock of the hub: the clock of the phone may be wrong. */
export function momentOf({ fetchedAtMs, ageMs }: WeatherReady): number {
  return fetchedAtMs + ageMs
}

/**
 * An answer as it stands at `nowMs`, for one received at `receivedAtMs` (both on the phone's clock, of which only the time
 * between them counts). It gets older while no newer one comes, and what has passed is no longer in it: hours, days, a rain
 * that ended, a turn that came.
 */
export function answerAt(
  answer: WeatherForecastAnswer,
  receivedAtMs: number,
  nowMs: number,
): WeatherForecastAnswer {
  if (answer.state !== 'ready') return answer
  const ageMs = answer.ageMs + Math.max(0, nowMs - receivedAtMs)
  const atMs = answer.fetchedAtMs + ageMs
  const today = dateInZone(atMs, zoneOf(answer))
  const { waitsForTurnUntilMs: turnMs, forecast, nextPrecipitation: next } = answer
  const { hourly, daily } = forecast
  // A rain whose end is not known is told as far as the source has hours.
  const lastHour = hourly?.at(-1)
  const rainEndMs =
    next.state !== 'expected'
      ? null
      : (next.endMs ?? (lastHour === undefined ? null : lastHour.startMs + HOUR_MS))
  return {
    ...answer,
    ageMs,
    expired: answer.expired || ageMs >= BELIEVED_MS,
    waitsForTurnUntilMs: turnMs !== null && turnMs > atMs ? turnMs : null,
    nextPrecipitation: rainEndMs !== null && rainEndMs <= atMs ? { state: 'unknown' } : next,
    forecast: {
      ...forecast,
      hourly: hourly?.filter((hour) => hour.startMs + HOUR_MS > atMs) ?? null,
      daily: daily?.filter((day) => day.date >= today) ?? null,
    },
  }
}

export interface MonthAskInput {
  readonly firstDayMs: number
  /** The day after the last one shown. */
  readonly endDayMs: number
  readonly todayMs: number
}

export interface DateSpan {
  readonly from: string
  readonly to: string
}

/** The dates to ask for a run of days, both included; `null` when no forecast can reach any of them. */
export function monthAsk({ firstDayMs, endDayMs, todayMs }: MonthAskInput): DateSpan | null {
  if (endDayMs <= todayMs || firstDayMs >= todayMs + MAX_DAYS * DAY_MS) return null
  // Past the last day a forecast can reach nothing is asked, so a list that grows further asks the same again.
  return {
    from: dateOfDay(firstDayMs),
    to: dateOfDay(Math.min(endDayMs - 1, todayMs + MAX_DAYS * DAY_MS)),
  }
}

const NO_DAYS: ReadonlyMap<string, WeatherDay> = new Map()

/** The days the answer has, by date. A day the source does not know is not in it. */
export function dayByDate(
  answer: WeatherForecastAnswer | undefined,
): ReadonlyMap<string, WeatherDay> {
  if (answer?.state !== 'ready' || answer.forecast.daily === null) return NO_DAYS
  return new Map(answer.forecast.daily.map((day) => [day.date, day]))
}

/** Dates in this form compare as text. */
export function daysAfter(
  days: readonly WeatherDay[] | null,
  today: string,
): readonly WeatherDay[] {
  return (days ?? []).filter((day) => day.date > today)
}

/** How many hours to ask, from the one running, to reach the end of a date; a day more, as the place may still be on the day before. */
export function hoursNeeded(date: string, today: string): number {
  const ahead = Math.max(0, Math.round((Date.parse(date) - Date.parse(today)) / DAY_MS))
  return Math.min(MAX_HOURS, (ahead + 2) * 24)
}

function saysSomething(hour: WeatherHour): boolean {
  return (
    hour.condition !== 'unknown' ||
    hour.temperature !== null ||
    hour.windSpeed !== null ||
    hour.precipitation !== null ||
    hour.precipitationProbability !== null
  )
}

/** The hours of a date at the place, up to the last one the source has any value for. */
export function hoursOfDate(
  hours: readonly WeatherHour[] | null,
  date: string,
  timeZone: string,
): readonly WeatherHour[] {
  const ofDate = (hours ?? []).filter((hour) => dateInZone(hour.startMs, timeZone) === date)
  return ofDate.slice(0, ofDate.findLastIndex(saysSomething) + 1)
}

/** The moment inside the date after which the source has no values; `null` when its values reach the end of the day. */
export function valuesEndMs(
  rows: readonly WeatherHour[],
  date: string,
  timeZone: string,
): number | null {
  const last = rows.at(-1)
  if (last === undefined) return null
  const endMs = last.startMs + HOUR_MS
  return dateInZone(endMs, timeZone) === date ? endMs : null
}

export interface WeatherNow {
  readonly condition: WeatherCondition
  readonly isDay: boolean | null
  readonly temperature: number | null
  /** Set when this is what was foreseen for an hour, not a reading. */
  readonly forecastForMs: number | null
}

/** What to show as now: the reading, or the hour foreseen for this moment once the reading is hours old. */
export function nowOf(answer: WeatherReady): WeatherNow | null {
  const { ageMs } = answer
  const { current, hourly } = answer.forecast
  if (current !== null && ageMs < READING_HOLDS_MS)
    return {
      condition: current.condition,
      isDay: current.isDay,
      temperature: current.temperature,
      forecastForMs: null,
    }
  const atMs = momentOf(answer)
  const running = hourly?.find((hour) => hour.startMs <= atMs && atMs < hour.startMs + HOUR_MS)
  if (running === undefined) return null
  return {
    condition: running.condition,
    isDay: running.isDay,
    temperature: running.temperature,
    forecastForMs: running.startMs,
  }
}

export interface WeatherStale {
  /** Why it was not refreshed: the source's reason, the place's turn in the requests of the day, or not known. */
  readonly why: WeatherFailureReason | 'turn' | 'old'
  readonly turnAtMs: number | null
}

/** `null` while nothing is wrong with the forecast. */
export function staleOf({
  refreshFailure,
  waitsForTurnUntilMs,
  expired,
}: WeatherReady): WeatherStale | null {
  if (refreshFailure !== null) return { why: refreshFailure.reason, turnAtMs: null }
  if (waitsForTurnUntilMs !== null) return { why: 'turn', turnAtMs: waitsForTurnUntilMs }
  return expired ? { why: 'old', turnAtMs: null } : null
}

export type PrecipitationLine =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'rain' | 'snow'
      readonly when: 'today' | 'tomorrow' | 'until'
      readonly atMs: number
    }
  | { readonly kind: 'rain' | 'snow'; readonly when: 'now'; readonly atMs: null }

/** "Rain from 16" as a fact; `null` when the hub does not know, or knows only part of the day ahead. */
export function precipitationLine(
  next: WeatherNextPrecipitation,
  nowMs: number,
  timeZone: string,
): PrecipitationLine | null {
  if (next.state === 'unknown') return null
  if (next.state === 'none') return next.untilMs >= nowMs + 23 * HOUR_MS ? { kind: 'none' } : null
  const { kind, startMs, endMs } = next
  if (startMs <= nowMs)
    return endMs === null ? { kind, when: 'now', atMs: null } : { kind, when: 'until', atMs: endMs }
  return {
    kind,
    when: dateInZone(startMs, timeZone) === dateInZone(nowMs, timeZone) ? 'today' : 'tomorrow',
    atMs: startMs,
  }
}

export type UvLevel = 'low' | 'moderate' | 'high' | 'veryHigh' | 'extreme'

/** The international scale, read on the whole number that is shown. */
export function uvLevelOf(index: number | null): UvLevel | null {
  if (index === null) return null
  const shown = Math.round(index)
  if (shown < 3) return 'low'
  if (shown < 6) return 'moderate'
  if (shown < 8) return 'high'
  return shown < 11 ? 'veryHigh' : 'extreme'
}
