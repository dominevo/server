import { z } from 'zod'
import { readingMeta } from '../units/quantity.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import {
  WeatherCreditSchema,
  WeatherDateSchema,
  WeatherFailureReasonSchema,
  WeatherForecastDataSchema,
  WeatherPlaceHitSchema,
  WeatherPlaceSearchInputSchema,
  WeatherPositionSchema,
} from './weather-forecast-source.cap.js'

/** The `weather.view` feature id: who holds it reads the forecast and keeps places of their own. */
export const WEATHER_VIEW_FEATURE = 'weather.view'

/** The id of the place every person has: the position of the installation. */
export const WEATHER_HOME_PLACE_ID = 'home'

/** The most places one person saves, the home not counted. */
export const WEATHER_PLACES_PER_PERSON = 10
/** The most places of people on one hub; the places of the house are counted apart. */
export const WEATHER_PLACES_TOTAL = 100
/** The most places of the house, the home not counted. */
export const WEATHER_HOUSE_PLACES_MAX = 20
/** How old a forecast may be and still be believed. */
export const WEATHER_BELIEVED_MS: number = 6 * 60 * 60 * 1_000
export const WEATHER_PLACE_NAME_MAX_LENGTH = 80
/** The most days and hours one answer carries. */
export const WEATHER_MAX_DAYS = 16
export const WEATHER_MAX_HOURS: number = WEATHER_MAX_DAYS * 24 + 1

/**
 * A place as a person's client sees it. It carries no coordinates: a client asks by `id`, and the
 * position of the home is not something a widget needs.
 */
export const WeatherPlaceSchema = z.object({
  /** Opaque and stable, whoever owns the place; never given to another one. */
  id: z.string().min(1),
  kind: z.enum(['home', 'saved']),
  /**
   * `house`: the home, and the places an administrator added for everybody. `mine`: the caller's own,
   * shown to nobody else through this capability.
   */
  owner: z.enum(['house', 'mine']),
  /** `null` for the home: the client writes its own word for it. */
  name: z.string().nullable(),
  region: z.string().nullable(),
  country: z.string().nullable(),
  /** `null` only for a home that could not be read this time. */
  timeZone: z.string().nullable(),
  /**
   * False only for a home whose position nobody set and the hub could not find; `null` for a home
   * that could not be read this time.
   */
  hasPosition: z.boolean().nullable(),
})
export type WeatherPlace = z.infer<typeof WeatherPlaceSchema>

export const WeatherSourceRefSchema = z.object({
  /** `<addonId>:<sourceId>`. */
  id: z.string().min(1),
  name: z.string().min(1),
  /** Shown wherever the forecast is shown. */
  credit: WeatherCreditSchema,
})
export type WeatherSourceRef = z.infer<typeof WeatherSourceRefSchema>

/** The last refresh that failed. */
export const WeatherRefreshFailureSchema = z.object({
  reason: WeatherFailureReasonSchema,
  atMs: z.number().int(),
})
export type WeatherRefreshFailure = z.infer<typeof WeatherRefreshFailureSchema>

export const WeatherForecastInputSchema = z.object({
  placeId: z.string().min(1).max(64).default(WEATHER_HOME_PLACE_ID),
  /** The most days to return, from today at the place or from `from`. */
  days: z.number().int().min(0).max(WEATHER_MAX_DAYS).default(WEATHER_MAX_DAYS),
  /**
   * The first and last DATE wanted, both included: a calendar asks a whole month at once. A day the
   * source does not know, and one already past, is absent from the answer, never an empty row.
   */
  from: WeatherDateSchema.optional(),
  to: WeatherDateSchema.optional(),
  /** Hours to return, from the hour now running. A widget asks for few, a day's detail for many. */
  hours: z.number().int().min(0).max(WEATHER_MAX_HOURS).default(48),
})
export type WeatherForecastInput = z.infer<typeof WeatherForecastInputSchema>

/**
 * The next rain or snow, worked out once on the hub from the hourly rows so that every screen tells
 * the same story. It is data: the client writes the sentence.
 *
 * An hour counts when it carries water and its chance is at least even, or not stated.
 */
export const WeatherNextPrecipitationSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('expected'),
    /** Sleet, freezing rain and hail count as rain. */
    kind: z.enum(['rain', 'snow']),
    /** The start of the first such hour. In the past when it is already falling. */
    startMs: z.number().int(),
    /** The start of the first dry hour after it; `null` when the hours known do not reach it. */
    endMs: z.number().int().nullable(),
    /** The highest chance of any of its hours. */
    probability: z.number().nullable().meta(readingMeta('percentage')),
    /** Rain and melted snow over its known hours. */
    amount: z.number().nullable().meta(readingMeta('precipitation')),
  }),
  /** Nothing until `untilMs`, which is at most a day ahead. */
  z.object({ state: z.literal('none'), untilMs: z.number().int() }),
  /** The source gives no hours, or none that say. */
  z.object({ state: z.literal('unknown') }),
])
export type WeatherNextPrecipitation = z.infer<typeof WeatherNextPrecipitationSchema>

/**
 * `ready`: a forecast, always of the ONE chosen source. When `refreshFailure` is set the refresh due
 * now failed and this is the last forecast that source gave, `ageMs` old.
 *
 * `home-not-set`: nobody set the position of the home and the hub could not find it. Not a failure:
 * somebody has to set it.
 *
 * `place-removed`: the place was there and was removed. Not a failure: choose another.
 *
 * `unavailable`: there is nothing to show, and why:
 * - `place-not-found`: the caller sees no such place. The place of another person answers this too.
 * - `home-position-unread`: the position could not be read this time.
 * - `no-forecast-yet`: the source gave no forecast for this place yet; `refreshFailure` says why.
 */
export const WeatherForecastAnswerSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ready'),
    place: WeatherPlaceSchema,
    source: WeatherSourceRefSchema,
    /** When the source was asked for what is served here. */
    fetchedAtMs: z.number().int(),
    ageMs: z.number().int().min(0),
    refreshFailure: WeatherRefreshFailureSchema.nullable(),
    /**
     * Why it is not newer when nothing failed: the places on the hub share the requests the source
     * allows, and this one is asked for again from this moment on. `null` when it is not due yet, was
     * just refreshed, or `refreshFailure` says why.
     */
    waitsForTurnUntilMs: z.number().int().nullable(),
    /**
     * The forecast is 6 hours old or older, whatever the cause. A screen still shows it with its
     * age; whoever DECIDES something on a value takes it as unknown.
     */
    expired: z.boolean(),
    forecast: WeatherForecastDataSchema,
    nextPrecipitation: WeatherNextPrecipitationSchema,
  }),
  z.object({ state: z.literal('home-not-set') }),
  z.object({ state: z.literal('place-removed') }),
  z.object({
    state: z.literal('unavailable'),
    reason: z.enum(['place-not-found', 'home-position-unread', 'no-forecast-yet']),
    refreshFailure: WeatherRefreshFailureSchema.nullable(),
  }),
])
export type WeatherForecastAnswer = z.infer<typeof WeatherForecastAnswerSchema>

export const WeatherAddPlaceInputSchema = WeatherPositionSchema.extend({
  name: z.string().trim().min(1).max(WEATHER_PLACE_NAME_MAX_LENGTH),
  region: z.string().trim().max(160).nullable().default(null),
  country: z.string().trim().max(160).nullable().default(null),
})
export type WeatherAddPlaceInput = z.infer<typeof WeatherAddPlaceInputSchema>

export const WeatherPlaceRefusalSchema = z.enum([
  /** No such place in the list asked to change. The home is in none, a house place in no person's. */
  'not-found',
  /** The caller already saved this position. */
  'duplicate',
  /** The caller holds the most places a person may save. */
  'person-limit',
  /** The hub holds the most places of people it keeps. */
  'hub-limit',
  /** The house holds the most places it may have. */
  'house-limit',
  /** The time zone is not one the hub knows. */
  'invalid-time-zone',
])
export type WeatherPlaceRefusal = z.infer<typeof WeatherPlaceRefusalSchema>

export const WeatherPlaceResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), place: WeatherPlaceSchema }),
  z.object({ ok: z.literal(false), reason: WeatherPlaceRefusalSchema }),
])
export type WeatherPlaceResult = z.infer<typeof WeatherPlaceResultSchema>

export const WeatherRemovePlaceResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), reason: WeatherPlaceRefusalSchema }),
])
export type WeatherRemovePlaceResult = z.infer<typeof WeatherRemovePlaceResultSchema>

export const WeatherPlaceSearchAnswerSchema = z.discriminatedUnion('state', [
  /** `ok` with no place is an answered search that found nothing. */
  z.object({
    state: z.literal('ok'),
    places: z.array(WeatherPlaceHitSchema),
    credit: WeatherCreditSchema,
  }),
  /** Too many searches: ask again later. */
  z.object({ state: z.literal('busy') }),
  z.object({ state: z.literal('failed'), reason: WeatherFailureReasonSchema }),
])
export type WeatherPlaceSearchAnswer = z.infer<typeof WeatherPlaceSearchAnswerSchema>

/**
 * `weather-forecast` (planning#1660, D1285) — the forecast, for a PERSON.
 *
 * One rule decides it: the `weather.view` feature. The source is one for the whole hub and an
 * administrator picks it on `weather-forecast-admin`, a cap of its own because a capability scope
 * reaches every method of its cap and this one is handed to a phone widget. A person sees the places
 * of the house, which an administrator changes there, and their own: the router stamps who is asking,
 * and nobody reads or changes another person's through this capability.
 */
export const weatherForecastCapability = {
  name: 'weather-forecast',
  scope: 'system',
  mode: 'singleton',
  role: { feature: WEATHER_VIEW_FEATURE },
  features: [
    {
      id: WEATHER_VIEW_FEATURE,
      app: 'viewer',
      label: { key: 'feature.weather.view', fallback: 'Weather' },
      description: {
        key: 'feature.weather.view.description',
        fallback: 'Read the weather forecast and keep a list of places.',
      },
      defaultRoles: ['admin', 'viewer'],
    },
  ],
  methods: {
    /** The forecast of the home, of a place of the house or of one of the caller's, refreshed first when it is due. */
    getForecast: method(WeatherForecastInputSchema, WeatherForecastAnswerSchema, {
      kind: 'query',
      caller: 'required',
      timeoutMs: 30_000,
    }),
    /** The home, the places of the house, then the caller's own, each in the order they were added. */
    listPlaces: method(z.object({}), z.array(WeatherPlaceSchema).readonly(), {
      kind: 'query',
      caller: 'required',
    }),
    /**
     * Find a place by name, to add it. `create`, as adding is: a credential that only reads the
     * weather (a phone widget, a watch) does not search.
     */
    searchPlaces: method(WeatherPlaceSearchInputSchema, WeatherPlaceSearchAnswerSchema, {
      kind: 'query',
      access: 'create',
      caller: 'required',
      timeoutMs: 30_000,
    }),
    /** Save a place of the caller. The position is kept rounded to about 1 km. */
    addPlace: method(WeatherAddPlaceInputSchema, WeatherPlaceResultSchema, {
      kind: 'mutation',
      caller: 'required',
    }),
    /** Give a place of the caller another name. */
    renamePlace: method(
      z.object({
        placeId: z.string().min(1).max(64),
        name: z.string().trim().min(1).max(WEATHER_PLACE_NAME_MAX_LENGTH),
      }),
      WeatherPlaceResultSchema,
      { kind: 'mutation', caller: 'required' },
    ),
    /** Remove a place of the caller; a later read of it answers `place-removed`. */
    removePlace: method(
      z.object({ placeId: z.string().min(1).max(64) }),
      WeatherRemovePlaceResultSchema,
      { kind: 'mutation', caller: 'required' },
    ),
  },
  vocabulary: {
    notOperatorFacing: 'a forecast is read by people and widgets, not a device action',
  },
} as const satisfies CapabilityDefinition
export type IWeatherForecastProvider = InferProvider<typeof weatherForecastCapability>
