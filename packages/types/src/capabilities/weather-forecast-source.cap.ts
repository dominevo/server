import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { readingMeta } from '../units/quantity.js'
import {
  method,
  optionalMethod,
  type CapabilityDefinition,
  type InferProvider,
} from './capability-definition.js'

/**
 * `weather-forecast-source` — collection cap: every addon that can answer a weather forecast
 * registers a provider here (planning#1660, D1285). One provider may offer SEVERAL sources, for
 * example one per account. Only the hub singleton `weather-forecast` calls it: it holds the chosen
 * source, the cache, the refresh interval and the back-off, so a source stays a plain translation of
 * one service.
 *
 * Numbers are the quantity base (D944). A value the service did not give, or gave with a "missing"
 * marker, is `null` and never `0` (D393). `[]` says "none"; `null` says "this source does not say".
 */

/** Decimals a coordinate keeps before it leaves the hub or enters a key: about 1 km. */
export const WEATHER_COORDINATE_DECIMALS = 2

/**
 * The sky, in one closed vocabulary. A code a source does not know is `unknown`, never a guess; a
 * reader older than a new word reads it as `unknown` too. Day or night is the separate `isDay`.
 */
export const WeatherConditionSchema = z
  .enum([
    'clear',
    'mostly-clear',
    'partly-cloudy',
    'cloudy',
    'fog',
    'haze',
    'drizzle',
    'light-rain',
    'rain',
    'heavy-rain',
    'rain-showers',
    'freezing-rain',
    'sleet',
    'light-snow',
    'snow',
    'heavy-snow',
    'snow-showers',
    'hail',
    'thunderstorm',
    'windy',
    'unknown',
  ])
  .catch('unknown')
export type WeatherCondition = z.infer<typeof WeatherConditionSchema>

/** What a current reading and an hour have in common. */
const WeatherPointFields = {
  condition: WeatherConditionSchema,
  /** `null` when the source does not say whether the sun is up. */
  isDay: z.boolean().nullable(),
  temperature: z
    .number()
    .nullable()
    .meta(readingMeta('temperature', { precision: 1 })),
  /** What it feels like. */
  apparentTemperature: z
    .number()
    .nullable()
    .meta(readingMeta('temperature', { precision: 1 })),
  dewPoint: z
    .number()
    .nullable()
    .meta(readingMeta('temperature', { precision: 1 })),
  humidity: z.number().nullable().meta(readingMeta('humidity')),
  /** At sea level. */
  pressure: z.number().nullable().meta(readingMeta('pressure')),
  windSpeed: z.number().nullable().meta(readingMeta('speed')),
  windGust: z.number().nullable().meta(readingMeta('speed')),
  /** Where the wind comes FROM, degrees clockwise from north. */
  windBearing: z.number().nullable().meta(readingMeta('angle')),
  cloudCover: z.number().nullable().meta(readingMeta('percentage')),
  uvIndex: z.number().nullable().meta(readingMeta('index')),
  visibility: z.number().nullable().meta(readingMeta('length')),
} as const

export const WeatherCurrentSchema = z.object({
  /** The moment the reading is for. */
  atMs: z.number().int(),
  ...WeatherPointFields,
})
export type WeatherCurrent = z.infer<typeof WeatherCurrentSchema>

export const WeatherHourSchema = z.object({
  /** The instant the hour starts. A row is an instant, so a day of a clock change has 23 or 25. */
  startMs: z.number().int(),
  ...WeatherPointFields,
  /** Rain and melted snow over the hour. */
  precipitation: z.number().nullable().meta(readingMeta('precipitation')),
  precipitationProbability: z.number().nullable().meta(readingMeta('percentage')),
})
export type WeatherHour = z.infer<typeof WeatherHourSchema>

/** A calendar date, `YYYY-MM-DD`. */
export const WeatherDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD')

export const WeatherDaySchema = z.object({
  /**
   * The calendar DATE in the place's own time zone. It is a date and not an instant: a reader never
   * turns it into a moment in its own zone, which would move it to the day before or after.
   */
  date: WeatherDateSchema,
  condition: WeatherConditionSchema,
  temperatureMax: z
    .number()
    .nullable()
    .meta(readingMeta('temperature', { precision: 1 })),
  temperatureMin: z
    .number()
    .nullable()
    .meta(readingMeta('temperature', { precision: 1 })),
  /** Rain and melted snow over the day. */
  precipitation: z.number().nullable().meta(readingMeta('precipitation')),
  precipitationProbability: z.number().nullable().meta(readingMeta('percentage')),
  /** Fresh snow over the day, as depth, in metres. */
  snowfall: z.number().nullable().meta(readingMeta('length')),
  windSpeedMax: z.number().nullable().meta(readingMeta('speed')),
  windGustMax: z.number().nullable().meta(readingMeta('speed')),
  windBearing: z.number().nullable().meta(readingMeta('angle')),
  uvIndexMax: z.number().nullable().meta(readingMeta('index')),
  /** Instants; `null` when unknown and where the sun does not rise or set that day. */
  sunriseMs: z.number().int().nullable(),
  sunsetMs: z.number().int().nullable(),
})
export type WeatherDay = z.infer<typeof WeatherDaySchema>

export const WeatherAlertSeveritySchema = z
  .enum(['extreme', 'severe', 'moderate', 'minor', 'unknown'])
  .catch('unknown')
export type WeatherAlertSeverity = z.infer<typeof WeatherAlertSeveritySchema>

export const WeatherAlertSchema = z.object({
  title: z.string(),
  severity: WeatherAlertSeveritySchema,
  startMs: z.number().int().nullable(),
  endMs: z.number().int().nullable(),
  description: z.string().nullable(),
  /** The issuer's page, `https:` or `http:` only. */
  url: z.string().nullable(),
})
export type WeatherAlert = z.infer<typeof WeatherAlertSchema>

/** One forecast. Each block is `null` when the source does not offer it; `[]` alerts = none now. */
export const WeatherForecastDataSchema = z.object({
  current: WeatherCurrentSchema.nullable(),
  hourly: z.array(WeatherHourSchema).nullable(),
  daily: z.array(WeatherDaySchema).nullable(),
  alerts: z.array(WeatherAlertSchema).nullable(),
})
export type WeatherForecastData = z.infer<typeof WeatherForecastDataSchema>

/** The credit a screen shows wherever it shows the data. */
export const WeatherCreditSchema = z.object({
  /** The full line, for a page. */
  text: z.string().min(1),
  /** A few words, for a widget. */
  shortText: z.string().min(1),
  url: z.string().min(1),
})
export type WeatherCredit = z.infer<typeof WeatherCreditSchema>

/** Why a source cannot be used now. */
export const WeatherSourceBlockedReasonSchema = z
  .enum(['disabled', 'key-missing', 'key-unavailable', 'other'])
  .catch('other')
export type WeatherSourceBlockedReason = z.infer<typeof WeatherSourceBlockedReasonSchema>

export const WeatherSourceInfoSchema = z.object({
  /** Provider-local id. The hub stamps it as `<addonId>:<id>`. */
  id: z.string().min(1),
  name: z.string().min(1),
  /** The `integration-instances` record the source comes from; absent for a built-in one. */
  instanceId: z.string().min(1).optional(),
  offers: z.object({
    current: z.boolean(),
    hourly: z.boolean(),
    daily: z.boolean(),
    alerts: z.boolean(),
  }),
  /** True when it implements `searchPlaces`. Stated, because a remote provider cannot be probed for a method. */
  findsPlaces: z.boolean(),
  /** The most calendar days one answer covers, today included. */
  daysAhead: z.number().int().min(1),
  credit: WeatherCreditSchema,
  /**
   * The most forecast requests the hub may send this source in 24 hours, over all places. The
   * source sets it well under the service's allowance; the hub derives the refresh interval from it.
   */
  requestsPerDay: z.number().int().min(1),
  /** `null` = usable now. */
  blocked: WeatherSourceBlockedReasonSchema.nullable(),
})
export type WeatherSourceInfo = z.infer<typeof WeatherSourceInfoSchema>

export const WeatherPositionSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  /** IANA zone of the place: it decides where a day starts. */
  timeZone: z.string().min(1).max(64),
})
export type WeatherPosition = z.infer<typeof WeatherPositionSchema>

/**
 * Why a refresh produced no forecast.
 * - `timeout` / `unreachable`: no answer.
 * - `rate-limited`: the service asked the hub to slow down, or its allowance is spent.
 * - `key-refused`: the service refused the key.
 * - `not-usable`: the source cannot be used now (switched off, no key).
 * - `bad-answer`: it answered with something that is not a forecast.
 * - `source-missing`: the chosen source is not there any more.
 * - `request-limit`: the hub's own daily limit is reached: of this source, or of the places one
 *   person may start in a day.
 */
export const WeatherFailureReasonSchema = z
  .enum([
    'timeout',
    'unreachable',
    'rate-limited',
    'key-refused',
    'not-usable',
    'bad-answer',
    'source-missing',
    'request-limit',
  ])
  .catch('unreachable')
export type WeatherFailureReason = z.infer<typeof WeatherFailureReasonSchema>

export const WeatherSourceForecastInputSchema = z.object({
  /** Provider-local source id. */
  sourceId: z.string().min(1),
  position: WeatherPositionSchema,
})
export type WeatherSourceForecastInput = z.infer<typeof WeatherSourceForecastInputSchema>

/** A failure is an ANSWER, never a thrown error; it names no position and no key. */
export const WeatherSourceForecastResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    forecast: WeatherForecastDataSchema,
    /** Until when the service says the answer stays good; the hub never asks earlier. */
    expiresAtMs: z.number().int().nullable(),
  }),
  z.object({
    ok: z.literal(false),
    reason: WeatherFailureReasonSchema,
    /** How long the service asked to wait. */
    retryAfterMs: z.number().int().min(0).optional(),
  }),
])
export type WeatherSourceForecastResult = z.infer<typeof WeatherSourceForecastResultSchema>

/** The longest place name searched for. */
export const WEATHER_PLACE_QUERY_MAX_LENGTH = 80
/** The most matches one search returns. */
export const WEATHER_PLACE_SEARCH_MAX_RESULTS = 20

export const WeatherPlaceSearchInputSchema = z.object({
  query: z.string().trim().min(2).max(WEATHER_PLACE_QUERY_MAX_LENGTH),
  /** The language names come back in (`en`, `it`). */
  locale: z.string().min(2).max(16).default('en'),
  limit: z.number().int().min(1).max(WEATHER_PLACE_SEARCH_MAX_RESULTS).default(10),
})
export type WeatherPlaceSearchInput = z.infer<typeof WeatherPlaceSearchInputSchema>

export const WeatherPlaceHitSchema = z.object({
  name: z.string().min(1),
  /** Region and country tell two towns of one name apart; `null` when unknown. */
  region: z.string().nullable(),
  country: z.string().nullable(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timeZone: z.string().min(1),
})
export type WeatherPlaceHit = z.infer<typeof WeatherPlaceHitSchema>

export const WeatherSourceSearchResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    places: z.array(WeatherPlaceHitSchema),
    credit: WeatherCreditSchema,
  }),
  z.object({
    ok: z.literal(false),
    reason: WeatherFailureReasonSchema,
    retryAfterMs: z.number().int().min(0).optional(),
  }),
])
export type WeatherSourceSearchResult = z.infer<typeof WeatherSourceSearchResultSchema>

export const weatherForecastSourceCapability = {
  name: 'weather-forecast-source',
  scope: 'system',
  mode: 'collection',
  internal: true,
  providerKind: 'weather',
  methods: {
    /** The sources this addon offers now, a blocked one included with its reason. No outbound call. */
    listSources: method(z.void(), z.array(WeatherSourceInfoSchema).readonly(), { auth: 'admin' }),
    /** Ask one source for the forecast of a position. One outbound call; the caller caches. */
    getForecast: method(WeatherSourceForecastInputSchema, WeatherSourceForecastResultSchema, {
      auth: 'admin',
      kind: 'query',
    }),
    /** Find places by name. Optional: a source without it leaves the search to the built-in one. */
    searchPlaces: optionalMethod(WeatherPlaceSearchInputSchema, WeatherSourceSearchResultSchema, {
      auth: 'admin',
      kind: 'query',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.INTERNAL },
} as const satisfies CapabilityDefinition
export type IWeatherForecastSourceProvider = InferProvider<typeof weatherForecastSourceCapability>
