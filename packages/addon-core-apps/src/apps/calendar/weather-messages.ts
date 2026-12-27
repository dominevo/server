/**
 * weather-messages — which sentence each state, reason and refusal of the weather gets. Literal keys, so the i18n guard
 * sees each one.
 */
import type { CalendarText } from './use-calendar-text.js'
import { clockLabel, shortDayTitle } from './calendar-format.js'
import { isSameDay } from './calendar-dates.js'
import { hourInZone } from './weather-format.js'
import type { PrecipitationLine, UvLevel, WeatherStale } from './weather-model.js'
import type {
  WeatherFailureReason,
  WeatherPlace,
  WeatherPlaceHit,
  WeatherPlaceRefusal,
  WeatherReady,
  WeatherUnavailable,
} from './weather-types.js'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

export const REASON_KEYS: Readonly<Record<WeatherFailureReason, string>> = {
  timeout: 'v2.calendarApp.weather.reason.timeout',
  unreachable: 'v2.calendarApp.weather.reason.unreachable',
  'rate-limited': 'v2.calendarApp.weather.reason.rate-limited',
  'key-refused': 'v2.calendarApp.weather.reason.key-refused',
  'not-usable': 'v2.calendarApp.weather.reason.not-usable',
  'bad-answer': 'v2.calendarApp.weather.reason.bad-answer',
  'source-missing': 'v2.calendarApp.weather.reason.source-missing',
  'request-limit': 'v2.calendarApp.weather.reason.request-limit',
}

/** Why a change of the places was not made. */
export type PlaceWriteFailure =
  | WeatherPlaceRefusal
  /** The hub does not let this person make it. */
  | 'forbidden'
  /** The hub does not take what was sent. */
  | 'invalid'
  /** The call itself did not work. */
  | 'failed'

export const PLACE_REFUSAL_KEYS: Readonly<Record<PlaceWriteFailure, string>> = {
  'not-found': 'v2.calendarApp.weather.refusal.not-found',
  duplicate: 'v2.calendarApp.weather.refusal.duplicate',
  'person-limit': 'v2.calendarApp.weather.refusal.person-limit',
  'hub-limit': 'v2.calendarApp.weather.refusal.hub-limit',
  'house-limit': 'v2.calendarApp.weather.refusal.house-limit',
  'invalid-time-zone': 'v2.calendarApp.weather.refusal.invalid-time-zone',
  forbidden: 'v2.calendarApp.weather.refusal.forbidden',
  invalid: 'v2.calendarApp.weather.refusal.invalid',
  failed: 'v2.calendarApp.weather.refusal.failed',
}

export const UV_KEYS: Readonly<Record<UvLevel, string>> = {
  low: 'v2.calendarApp.weather.uv.low',
  moderate: 'v2.calendarApp.weather.uv.moderate',
  high: 'v2.calendarApp.weather.uv.high',
  veryHigh: 'v2.calendarApp.weather.uv.veryHigh',
  extreme: 'v2.calendarApp.weather.uv.extreme',
}

const STALE_KEYS: Readonly<Record<WeatherStale['why'], string>> = {
  timeout: 'v2.calendarApp.weather.stale.notAnswering',
  unreachable: 'v2.calendarApp.weather.stale.notAnswering',
  'bad-answer': 'v2.calendarApp.weather.stale.notAnswering',
  'rate-limited': 'v2.calendarApp.weather.stale.limit',
  'request-limit': 'v2.calendarApp.weather.stale.limit',
  'key-refused': 'v2.calendarApp.weather.stale.key',
  'not-usable': 'v2.calendarApp.weather.stale.source',
  'source-missing': 'v2.calendarApp.weather.stale.source',
  turn: 'v2.calendarApp.weather.stale.turn',
  old: 'v2.calendarApp.weather.stale.old',
}

type Falling = Exclude<PrecipitationLine, { readonly kind: 'none' }>
const NEXT_KEYS: Readonly<Record<Falling['kind'], Readonly<Record<Falling['when'], string>>>> = {
  rain: {
    today: 'v2.calendarApp.weather.next.rain.today',
    tomorrow: 'v2.calendarApp.weather.next.rain.tomorrow',
    until: 'v2.calendarApp.weather.next.rain.until',
    now: 'v2.calendarApp.weather.next.rain.now',
  },
  snow: {
    today: 'v2.calendarApp.weather.next.snow.today',
    tomorrow: 'v2.calendarApp.weather.next.snow.tomorrow',
    until: 'v2.calendarApp.weather.next.snow.until',
    now: 'v2.calendarApp.weather.next.snow.now',
  },
}

/** "rain from 16". */
export function precipitationText(
  line: PrecipitationLine,
  locale: string,
  timeZone: string,
  t: CalendarText,
): string {
  if (line.kind === 'none') return t('v2.calendarApp.weather.next.none')
  return t(
    NEXT_KEYS[line.kind][line.when],
    line.atMs === null ? undefined : { hour: hourInZone(line.atMs, locale, timeZone) },
  )
}

/** When a forecast was read, and how old it is by now. */
export type ForecastAge = Pick<WeatherReady, 'fetchedAtMs' | 'ageMs'>

/** The words of an age, by the size of the number in them. */
interface AgeKeys {
  readonly minutes: string
  readonly hours: string
  readonly days: string
}
/** A sentence of its own, after the reason. */
const STALE_AGE: AgeKeys = {
  minutes: 'v2.calendarApp.weather.stale.minutes',
  hours: 'v2.calendarApp.weather.stale.hours',
  days: 'v2.calendarApp.weather.stale.days',
}
/** A few words at the end of a line. */
const SHORT_AGE: AgeKeys = {
  minutes: 'v2.calendarApp.weather.age.minutes',
  hours: 'v2.calendarApp.weather.age.hours',
  days: 'v2.calendarApp.weather.age.days',
}

function tellAge(
  keys: AgeKeys,
  { fetchedAtMs, ageMs }: ForecastAge,
  locale: string,
  t: CalendarText,
): string {
  const time = clockLabel(fetchedAtMs, locale)
  if (ageMs < HOUR_MS)
    return t(keys.minutes, { time, count: Math.max(1, Math.round(ageMs / MINUTE_MS)) })
  if (ageMs < 2 * DAY_MS) return t(keys.hours, { time, count: Math.round(ageMs / HOUR_MS) })
  return t(keys.days, {
    day: shortDayTitle(fetchedAtMs, locale),
    count: Math.round(ageMs / DAY_MS),
  })
}

/** "forecast of 08:10, 10 hours ago". */
export function ageText(age: ForecastAge, locale: string, t: CalendarText): string {
  return tellAge(SHORT_AGE, age, locale, t)
}

/** Why the forecast is an old one, then of when it is and how long ago that was. */
export function staleText(
  stale: WeatherStale,
  age: ForecastAge,
  locale: string,
  t: CalendarText,
): string {
  const why = t(
    STALE_KEYS[stale.why],
    stale.turnAtMs === null ? undefined : { time: clockLabel(stale.turnAtMs, locale) },
  )
  return `${why} ${tellAge(STALE_AGE, age, locale, t)}`
}

/** "upd. at 14:20", with the day when it was not today. */
export function updatedText(
  fetchedAtMs: number,
  nowMs: number,
  locale: string,
  t: CalendarText,
): string {
  const time = clockLabel(fetchedAtMs, locale)
  return isSameDay(fetchedAtMs, nowMs)
    ? t('v2.calendarApp.weather.updatedAt', { time })
    : t('v2.calendarApp.weather.updatedOn', { time, day: shortDayTitle(fetchedAtMs, locale) })
}

/** Why there is nothing to show, for a place that exists. */
export function unavailableText(
  { reason, refreshFailure }: WeatherUnavailable,
  t: CalendarText,
): string {
  if (reason === 'home-position-unread')
    return t('v2.calendarApp.weather.state.unavailable.homeUnread')
  return refreshFailure === null
    ? t('v2.calendarApp.weather.state.unavailable.noForecast')
    : t(REASON_KEYS[refreshFailure.reason])
}

/** The home has no name of its own: every language has its word for it. */
export function placeName({ name }: Pick<WeatherPlace, 'name'>, t: CalendarText): string {
  return name ?? t('v2.calendarApp.weather.home')
}

/** "North Shore, Exampleland"; absent when neither is known. */
export function placeDetail({
  region,
  country,
}: Pick<WeatherPlaceHit, 'region' | 'country'>): string | undefined {
  const known = [region, country].filter((part) => part !== null && part !== '')
  return known.length === 0 ? undefined : known.join(', ')
}
