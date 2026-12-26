/**
 * The built-in source: https://open-meteo.com/en/docs, free without a key for home automation.
 *
 * Times are asked as unix seconds, so an hour is an instant whatever the clocks do. A DAY of the
 * answer starts at midnight under ONE offset, the one of the moment of the request
 * (`utc_offset_seconds`), also past a clock change: its date is read under that offset. Read in the
 * zone itself, every day after the end of summer time would land on the date before.
 *
 * Some hourly values describe the hour that ENDS at their time ("sum of the preceding hour"). An hour
 * here is told from its start, so they are read one row further on; the last hour has none.
 */
import {
  type BoundedJsonRequest,
  fetchBoundedJson,
  type IScopedLogger,
  isUsableTimeZone,
  type IWeatherForecastSourceProvider,
  type WeatherCondition,
  weatherFailureOfHttp,
  type WeatherForecastData,
  type WeatherPlaceHit,
  type WeatherPlaceSearchInput,
  type WeatherPosition,
  type WeatherSourceForecastResult,
  type WeatherSourceInfo,
  type WeatherSourceSearchResult,
} from '@dominevo/types'
import { z } from 'zod'
import { roundCoordinate } from './places-store.js'

export const OPEN_METEO_SOURCE_ID = 'open-meteo'
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast'
const SEARCH_URL = 'https://geocoding-api.open-meteo.com/v1/search'
/** Generic on purpose: the service sees an application name, never a site or a person. */
export const WEATHER_USER_AGENT = 'Dominevo-Weather/1'
const REQUEST_TIMEOUT_MS = 10_000
const MAX_BYTES = 1024 * 1024
const FORECAST_DAYS = 16
const SEC = 1_000
const HOUR_SEC = 60 * 60
const HALF_DAY_SEC = 12 * HOUR_SEC

/**
 * The free allowance is 10,000 calls a day, and a request with many variables counts as several: the
 * service bills one of ours as about 5. 600 a day therefore stay near a third of it.
 */
const REQUESTS_PER_DAY = 600

const SOURCE: WeatherSourceInfo = {
  id: OPEN_METEO_SOURCE_ID,
  name: 'Open-Meteo',
  offers: { current: true, hourly: true, daily: true, alerts: false },
  findsPlaces: true,
  daysAhead: FORECAST_DAYS,
  credit: {
    text: 'Weather data by Open-Meteo.com',
    shortText: 'Open-Meteo.com',
    url: 'https://open-meteo.com/',
  },
  requestsPerDay: REQUESTS_PER_DAY,
  blocked: null,
}

const POINT_VARIABLES = [
  'weather_code',
  'is_day',
  'temperature_2m',
  'apparent_temperature',
  'dew_point_2m',
  'relative_humidity_2m',
  'pressure_msl',
  'wind_speed_10m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'cloud_cover',
  'uv_index',
  'visibility',
] as const
const HOUR_VARIABLES = ['precipitation', 'precipitation_probability'] as const
const DAY_VARIABLES = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_sum',
  'precipitation_probability_max',
  'snowfall_sum',
  'wind_speed_10m_max',
  'wind_gusts_10m_max',
  'wind_direction_10m_dominant',
  'uv_index_max',
  'sunrise',
  'sunset',
] as const

const Reading = z.number().nullable().optional()
const Column = z.array(z.number().nullable()).optional()

function shapeOf<K extends string, S extends z.ZodType>(
  names: readonly K[],
  schema: S,
): Record<K, S> {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- documented type boundary: `fromEntries` widens the literal keys it was given
  return Object.fromEntries(names.map((name) => [name, schema])) as Record<K, S>
}

const AnswerSchema = z.object({
  utc_offset_seconds: z.number(),
  current: z.object({ time: z.number(), ...shapeOf(POINT_VARIABLES, Reading) }).optional(),
  hourly: z.object({
    time: z.array(z.number()),
    ...shapeOf([...POINT_VARIABLES, ...HOUR_VARIABLES], Column),
  }),
  daily: z.object({ time: z.array(z.number()), ...shapeOf(DAY_VARIABLES, Column) }),
})

/** WMO weather interpretation codes, as the service documents them. */
const CONDITION_BY_CODE: Readonly<Record<number, WeatherCondition>> = {
  0: 'clear',
  1: 'mostly-clear',
  2: 'partly-cloudy',
  3: 'cloudy',
  45: 'fog',
  48: 'fog',
  51: 'drizzle',
  53: 'drizzle',
  55: 'drizzle',
  56: 'freezing-rain',
  57: 'freezing-rain',
  61: 'light-rain',
  63: 'rain',
  65: 'heavy-rain',
  66: 'freezing-rain',
  67: 'freezing-rain',
  71: 'light-snow',
  73: 'snow',
  75: 'heavy-snow',
  77: 'light-snow',
  80: 'rain-showers',
  81: 'rain-showers',
  82: 'heavy-rain',
  85: 'snow-showers',
  86: 'snow-showers',
  95: 'thunderstorm',
  96: 'hail',
  97: 'thunderstorm',
  99: 'hail',
}

/** WMO codes from here on are something that falls, and are about the hour before their time. */
const FIRST_FALLING_CODE = 51
const isFalling = (code: number | null): boolean => code !== null && code >= FIRST_FALLING_CODE

/** The hourly variables the service documents as "preceding hour"; the others are of the instant. */
const PRECEDING_HOUR: ReadonlySet<string> = new Set([
  'precipitation',
  'precipitation_probability',
  'wind_gusts_10m',
  'uv_index',
])

/** The code of the hour from its start: what falls in it, else the sky as it opens. */
function hourCode(own: number | null, next: number | null): number | null {
  if (isFalling(next)) return next
  return isFalling(own) ? next : own
}

export type UnknownCode = (code: number) => void

type PointName = (typeof POINT_VARIABLES)[number]
type HourName = PointName | (typeof HOUR_VARIABLES)[number]

function pointOf(
  read: (name: PointName) => number | null,
  conditionOf: (code: number | null) => WeatherCondition,
) {
  const isDay = read('is_day')
  return {
    condition: conditionOf(read('weather_code')),
    isDay: isDay === null ? null : isDay === 1,
    temperature: read('temperature_2m'),
    apparentTemperature: read('apparent_temperature'),
    dewPoint: read('dew_point_2m'),
    humidity: read('relative_humidity_2m'),
    pressure: read('pressure_msl'),
    windSpeed: read('wind_speed_10m'),
    windGust: read('wind_gusts_10m'),
    windBearing: read('wind_direction_10m'),
    cloudCover: read('cloud_cover'),
    uvIndex: read('uv_index'),
    visibility: read('visibility'),
  }
}

/** The answer as a forecast; `null` when it is not one. */
export function parseOpenMeteoForecast(
  body: unknown,
  onUnknownCode: UnknownCode,
): WeatherForecastData | null {
  const parsed = AnswerSchema.safeParse(body)
  if (!parsed.success) return null
  const { current, hourly, daily, utc_offset_seconds: offsetSec } = parsed.data
  const conditionOf = (code: number | null): WeatherCondition => {
    if (code === null) return 'unknown'
    const known = CONDITION_BY_CODE[code]
    if (known === undefined) onUnknownCode(code)
    return known ?? 'unknown'
  }
  return {
    current:
      current === undefined
        ? null
        : { atMs: current.time * SEC, ...pointOf((name) => current[name] ?? null, conditionOf) },
    hourly: hourly.time.map((time, i) => {
      const own = (name: HourName) => hourly[name]?.[i] ?? null
      const hasNext = hourly.time[i + 1] === time + HOUR_SEC
      const next = (name: HourName) => (hasNext ? (hourly[name]?.[i + 1] ?? null) : null)
      const read = (name: HourName): number | null => {
        if (name === 'weather_code') return hourCode(own(name), next(name))
        return PRECEDING_HOUR.has(name) ? next(name) : own(name)
      }
      return {
        startMs: time * SEC,
        ...pointOf(read, conditionOf),
        precipitation: read('precipitation'),
        precipitationProbability: read('precipitation_probability'),
      }
    }),
    daily: daily.time.map((time, i) => {
      const snowfallCm = daily.snowfall_sum?.[i] ?? null
      const sunrise = daily.sunrise?.[i] ?? null
      const sunset = daily.sunset?.[i] ?? null
      // Where the sun does not rise or set the two are not a pair in order.
      const sunMoves = sunrise !== null && sunset !== null && sunrise > 0 && sunset > sunrise
      return {
        // Noon under the answer's own offset: the date holds even if a midnight were an hour off.
        date: new Date((time + offsetSec + HALF_DAY_SEC) * SEC).toISOString().slice(0, 10),
        condition: conditionOf(daily.weather_code?.[i] ?? null),
        temperatureMax: daily.temperature_2m_max?.[i] ?? null,
        temperatureMin: daily.temperature_2m_min?.[i] ?? null,
        precipitation: daily.precipitation_sum?.[i] ?? null,
        precipitationProbability: daily.precipitation_probability_max?.[i] ?? null,
        snowfall: snowfallCm === null ? null : snowfallCm / 100,
        windSpeedMax: daily.wind_speed_10m_max?.[i] ?? null,
        windGustMax: daily.wind_gusts_10m_max?.[i] ?? null,
        windBearing: daily.wind_direction_10m_dominant?.[i] ?? null,
        uvIndexMax: daily.uv_index_max?.[i] ?? null,
        sunriseMs: sunMoves ? sunrise * SEC : null,
        sunsetMs: sunMoves ? sunset * SEC : null,
      }
    }),
    alerts: null,
  }
}

const SearchAnswerSchema = z.object({
  /** Left out when nothing matched. */
  results: z
    .array(
      z.object({
        name: z.string().min(1),
        latitude: z.number(),
        longitude: z.number(),
        timezone: z.string().optional(),
        admin1: z.string().optional(),
        country: z.string().optional(),
      }),
    )
    .default([]),
})

function textOf(value: string | undefined): string | null {
  return value === undefined || value === '' ? null : value
}

/** The matches; one without a usable time zone cannot have a forecast by day and is left out. */
export function parseOpenMeteoPlaces(body: unknown): readonly WeatherPlaceHit[] | null {
  const parsed = SearchAnswerSchema.safeParse(body)
  if (!parsed.success) return null
  return parsed.data.results.flatMap((hit) => {
    if (hit.timezone === undefined || !isUsableTimeZone(hit.timezone)) return []
    return [
      {
        name: hit.name,
        region: textOf(hit.admin1),
        country: textOf(hit.country),
        latitude: roundCoordinate(hit.latitude),
        longitude: roundCoordinate(hit.longitude),
        timeZone: hit.timezone,
      },
    ]
  })
}

export function openMeteoForecastUrl(position: WeatherPosition): string {
  const url = new URL(FORECAST_URL)
  url.searchParams.set('latitude', String(roundCoordinate(position.latitude)))
  url.searchParams.set('longitude', String(roundCoordinate(position.longitude)))
  url.searchParams.set('timezone', position.timeZone)
  url.searchParams.set('timeformat', 'unixtime')
  url.searchParams.set('wind_speed_unit', 'ms')
  url.searchParams.set('forecast_days', String(FORECAST_DAYS))
  url.searchParams.set('current', POINT_VARIABLES.join(','))
  url.searchParams.set('hourly', [...POINT_VARIABLES, ...HOUR_VARIABLES].join(','))
  url.searchParams.set('daily', DAY_VARIABLES.join(','))
  return url.toString()
}

function searchUrl(input: WeatherPlaceSearchInput): string {
  const url = new URL(SEARCH_URL)
  url.searchParams.set('name', input.query)
  url.searchParams.set('count', String(input.limit))
  url.searchParams.set('language', (input.locale.split(/[-_]/)[0] ?? 'en').toLowerCase())
  url.searchParams.set('format', 'json')
  return url.toString()
}

export function createOpenMeteoSource(deps: {
  readonly fetchFn: typeof fetch
  readonly logger: IScopedLogger
  readonly now: () => number
}): IWeatherForecastSourceProvider {
  const seenCodes = new Set<number>()
  const onUnknownCode: UnknownCode = (code) => {
    if (seenCodes.has(code)) return
    seenCodes.add(code)
    deps.logger.warn('weather forecast: a condition code has no meaning here', {
      meta: { sourceId: OPEN_METEO_SOURCE_ID, code },
    })
  }
  const requestOf = (url: string): BoundedJsonRequest => ({
    fetchFn: deps.fetchFn,
    url,
    headers: { 'user-agent': WEATHER_USER_AGENT },
    timeoutMs: REQUEST_TIMEOUT_MS,
    maxBytes: MAX_BYTES,
    now: deps.now,
  })
  return {
    listSources: async () => [SOURCE],

    getForecast: async ({ sourceId, position }): Promise<WeatherSourceForecastResult> => {
      if (sourceId !== OPEN_METEO_SOURCE_ID) return { ok: false, reason: 'source-missing' }
      const answer = await fetchBoundedJson(requestOf(openMeteoForecastUrl(position)))
      if (!answer.ok) return weatherFailureOfHttp(answer)
      const forecast = parseOpenMeteoForecast(answer.body, onUnknownCode)
      // The service names no expiry: the hub's own interval decides.
      return forecast === null
        ? { ok: false, reason: 'bad-answer' }
        : { ok: true, forecast, expiresAtMs: null }
    },

    searchPlaces: async (input): Promise<WeatherSourceSearchResult> => {
      const answer = await fetchBoundedJson(requestOf(searchUrl(input)))
      if (!answer.ok) return weatherFailureOfHttp(answer)
      const places = parseOpenMeteoPlaces(answer.body)
      if (places === null) return { ok: false, reason: 'bad-answer' }
      return {
        ok: true,
        places: [...places],
        credit: {
          text: 'Place search by Open-Meteo.com, place names from GeoNames',
          shortText: 'GeoNames',
          url: 'https://www.geonames.org/',
        },
      }
    },
  }
}
