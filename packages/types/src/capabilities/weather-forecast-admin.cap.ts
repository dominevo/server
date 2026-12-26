import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import {
  WEATHER_PLACE_NAME_MAX_LENGTH,
  WeatherAddPlaceInputSchema,
  WeatherPlaceResultSchema,
  WeatherRefreshFailureSchema,
  WeatherRemovePlaceResultSchema,
} from './weather-forecast.cap.js'
import { WeatherSourceInfoSchema } from './weather-forecast-source.cap.js'

/** A source as the hub lists it: the id is stamped, and how it has been doing is added. */
export const WeatherSourceEntrySchema = WeatherSourceInfoSchema.extend({
  /** `<addonId>:<sourceId>`, the id {@link weatherForecastAdminCapability} stores. */
  id: z.string().min(1),
  providerAddonId: z.string().min(1),
  /** The source every forecast comes from. */
  selected: z.boolean(),
  /** Since the hub started; `null` = none yet. */
  lastFetchedAtMs: z.number().int().nullable(),
  /** The last failure not followed by a success. */
  lastFailure: WeatherRefreshFailureSchema.nullable(),
  /** Forecast requests in the last 24 hours, since the hub started at the earliest. */
  requestsLast24h: z.number().int().min(0),
  /**
   * How often the home and each place of the house are asked for now. They have a part of the
   * source's allowance of their own, so the places of people do not make it longer.
   */
  refreshIntervalMs: z.number().int().min(0),
  /** The same for each place of a person: longer when many of them share the rest. */
  personalRefreshIntervalMs: z.number().int().min(0),
})
export type WeatherSourceEntry = z.infer<typeof WeatherSourceEntrySchema>

export const WeatherSourcesAnswerSchema = z.object({
  /** The chosen source. It may be missing from `sources`: its integration is gone or did not answer. */
  selectedSourceId: z.string().min(1),
  /** The source used while nobody chose one. */
  defaultSourceId: z.string().min(1),
  sources: z.array(WeatherSourceEntrySchema),
  /** The addons whose sources could not be listed: their absence is not "no source". */
  unanswered: z.array(z.string()),
})
export type WeatherSourcesAnswer = z.infer<typeof WeatherSourcesAnswerSchema>

export const WeatherSetSourceResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), selectedSourceId: z.string().min(1) }),
  z.object({ ok: z.literal(false), reason: z.enum(['source-not-found', 'source-not-usable']) }),
])
export type WeatherSetSourceResult = z.infer<typeof WeatherSetSourceResultSchema>

/**
 * `weather-forecast-admin` (planning#1660, D1285) — what an administrator decides for
 * everybody: the source of the forecast, and the places of the house.
 *
 * The choice is a stored SOURCE id and not the active provider of a singleton: one addon may offer
 * several sources, one per account, and a provider choice could not tell them apart.
 *
 * Everybody who sees the weather sees the places of the house (`weather-forecast.listPlaces`). A
 * person's own places are not readable here.
 */
export const weatherForecastAdminCapability = {
  name: 'weather-forecast-admin',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** Every source on the hub, the chosen one marked. */
    listSources: method(z.void(), WeatherSourcesAnswerSchema, { auth: 'admin', kind: 'query' }),
    /** Choose the source; `null` goes back to the built-in one. */
    setSource: method(
      z.object({ sourceId: z.string().min(1).max(256).nullable() }),
      WeatherSetSourceResultSchema,
      { auth: 'admin', kind: 'mutation' },
    ),
    /** Add a place of the house. The position is kept rounded to about 1 km. */
    addHousePlace: method(WeatherAddPlaceInputSchema, WeatherPlaceResultSchema, {
      auth: 'admin',
      kind: 'mutation',
    }),
    /** Give a place of the house another name. */
    renameHousePlace: method(
      z.object({
        placeId: z.string().min(1).max(64),
        name: z.string().trim().min(1).max(WEATHER_PLACE_NAME_MAX_LENGTH),
      }),
      WeatherPlaceResultSchema,
      { auth: 'admin', kind: 'mutation' },
    ),
    /** Never refused because something names the place: a later read answers `place-removed`. */
    removeHousePlace: method(
      z.object({ placeId: z.string().min(1).max(64) }),
      WeatherRemovePlaceResultSchema,
      { auth: 'admin', kind: 'mutation' },
    ),
    /** A person was deleted: their places go, with the forecasts only those places needed. */
    removeUser: method(
      z.object({ userId: z.string().min(1) }),
      z.object({ removed: z.number().int().min(0) }),
      { auth: 'admin', kind: 'mutation' },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition
export type IWeatherForecastAdminProvider = InferProvider<typeof weatherForecastAdminCapability>
