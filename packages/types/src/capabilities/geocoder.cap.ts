import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `geocoder` — the address of a position and the position of an address (planning#1383).
 *
 * The HUB is the only client of the geocoding service: one queue per provider, at least 1.1 s
 * between two upstream requests, positions rounded to 4 decimals (~11 m) before they are asked or
 * cached, and a persisted cache so a position is looked up once. A browser, a phone or an addon
 * never calls the service itself.
 *
 * The answers stay apart (D393): `found`, `none` (the service answered and knows no address here),
 * `off` (no service is configured, the operator's blank field) and `failed` (the lookup did not
 * produce an answer). A failed lookup is never `none`.
 */

/** The address of a position, as the service named it. */
export const GeoAddressSchema = z.object({
  /** The full one-line address. */
  displayName: z.string().min(1),
  /** The town, village or city, when the service names one. */
  locality: z.string().optional(),
  country: z.string().optional(),
})
export type GeoAddress = z.infer<typeof GeoAddressSchema>

export const GeocoderStatusSchema = z.object({
  /** False when the operator cleared the service address: every lookup answers `off`. */
  enabled: z.boolean(),
  /** The host positions and searches are sent to, for the privacy note; `null` when off. */
  host: z.string().nullable(),
})
export type GeocoderStatus = z.infer<typeof GeocoderStatusSchema>

export const GeocoderReverseResultSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('found'), address: GeoAddressSchema }),
  z.object({ state: z.literal('none') }),
  z.object({ state: z.literal('off') }),
  z.object({ state: z.literal('failed') }),
])
export type GeocoderReverseResult = z.infer<typeof GeocoderReverseResultSchema>

export const GeoSearchHitSchema = z.object({
  displayName: z.string().min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
})
export type GeoSearchHit = z.infer<typeof GeoSearchHitSchema>

export const GeocoderSearchResultSchema = z.object({
  /** `ok` with no hit is an answered search that found nothing. */
  state: z.enum(['ok', 'off', 'failed']),
  results: z.array(GeoSearchHitSchema),
})
export type GeocoderSearchResult = z.infer<typeof GeocoderSearchResultSchema>

/** The most hits a search returns. */
export const GEOCODER_SEARCH_MAX_LIMIT = 10
/** The longest query the hub forwards. */
export const GEOCODER_QUERY_MAX_LENGTH = 200

export const geocoderCapability = {
  name: 'geocoder',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** Whether address lookups are on, and the host they go to. */
    getStatus: method(z.object({}), GeocoderStatusSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
    }),
    /**
     * The address of a position. Asked through the hub's single queue and cache, so many askers of
     * one position cost one upstream request. `deviceId` names the device the position belongs to,
     * only for the log line and the device access check.
     */
    reverse: method(
      z.object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        /** The language the address is written in (`en`, `it`). */
        locale: z.string().min(2).max(16).default('en'),
        deviceId: z.number().int().positive().optional(),
      }),
      GeocoderReverseResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'query', timeoutMs: 30_000 },
    ),
    /** Find an address on the map: the matches of a free-text query. */
    search: method(
      z.object({
        query: z.string().trim().min(1).max(GEOCODER_QUERY_MAX_LENGTH),
        locale: z.string().min(2).max(16).default('en'),
        limit: z.number().int().min(1).max(GEOCODER_SEARCH_MAX_LIMIT).default(5),
      }),
      GeocoderSearchResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'query', timeoutMs: 30_000 },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition

export type IGeocoderProvider = InferProvider<typeof geocoderCapability>
