import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `places` — the named circles an operator draws on the map ("Office", "Gym").
 * A place has no special kind: presence is the name of the place a device is
 * in, or `not_home` outside every place. Membership is derived from a device's
 * latest location fix; a measurement that is missing is `null`, never `0`.
 */

/** Smallest radius a place may have, in metres. */
export const PLACE_MIN_RADIUS_M = 50
/** Radius a new place gets when none is given, in metres. */
export const PLACE_DEFAULT_RADIUS_M = 150

/** Stable error codes of a refused places write (their text is in the `server` catalog). */
export const PLACE_DUPLICATE_NAME_CODE = 'system.places-duplicate-name'
export const PLACE_INVALID_CODE = 'system.places-invalid'

const PlaceFieldsSchema = z.object({
  name: z.string().trim().min(1).max(64),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  radiusM: z.number().int().min(PLACE_MIN_RADIUS_M).default(PLACE_DEFAULT_RADIUS_M),
  icon: z.string().min(1).max(64).optional(),
})

export const PlaceSchema = PlaceFieldsSchema.extend({ id: z.string().min(1) })
export type Place = z.infer<typeof PlaceSchema>

/** What an operator submits: without `id` it creates a place, with it it edits one. */
export const PlaceInputSchema = PlaceFieldsSchema.extend({ id: z.string().min(1).optional() })
export type PlaceInput = z.input<typeof PlaceInputSchema>

export const PlaceMembershipSchema = z.object({
  /** Places the device is inside right now. */
  placeIds: z.array(z.string()),
  /** When the fix behind this answer was taken; `null` when no fix is known. */
  lastFixAt: z.number().nullable(),
  /** The presence state (a place name or `not_home`); `null` when unknown. */
  presence: z.string().nullable(),
})
export type PlaceMembership = z.infer<typeof PlaceMembershipSchema>

export const PlacesMapSettingsSchema = z.object({
  /** Raster tile URL template with `{z}`, `{x}`, `{y}`. The tile host sees the viewed area. */
  tileUrl: z.string(),
  attribution: z.string(),
  /** Address search endpoint; `null` = search off. */
  geocoderUrl: z.string().nullable(),
})
export type PlacesMapSettings = z.infer<typeof PlacesMapSettingsSchema>

export const placesCapability = {
  name: 'places',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** Every place, in name order. */
    list: method(z.object({}), z.array(PlaceSchema), {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
    }),
    /** Create a place, or edit one by `id`. Names are unique, ignoring case. */
    upsert: method(PlaceInputSchema, PlaceSchema, {
      role: 'admin',
      auth: 'admin',
      kind: 'mutation',
      access: 'create',
    }),
    /** Delete a place; `removed` is false when there was none. */
    remove: method(z.object({ id: z.string().min(1) }), z.object({ removed: z.boolean() }), {
      role: 'admin',
      auth: 'admin',
      kind: 'mutation',
      access: 'delete',
    }),
    /**
     * Which places a device is in, from its latest fix. Per-device presence is personal data:
     * admin only here; viewers get the presence verdict through the `presence` cap under device access.
     */
    getMembership: method(z.object({ deviceId: z.string().min(1) }), PlaceMembershipSchema, {
      role: 'admin',
      auth: 'admin',
      kind: 'query',
    }),
    /** The map tile source, attribution and optional address search of the cluster. */
    getMapSettings: method(z.object({}), PlacesMapSettingsSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition

export type IPlacesProvider = InferProvider<typeof placesCapability>
