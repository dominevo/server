import {
  type DefinedRecordKind,
  defineRecordKinds,
  GeoAddressSchema,
  type GeoAddress,
} from '@dominevo/types'
import { z } from 'zod'

/** A looked-up address is kept this long; a street rarely changes its name. */
export const GEOCODER_CACHE_TTL_MS: number = 90 * 24 * 60 * 60 * 1_000

export interface GeocoderLookupRow {
  readonly address: GeoAddress
}
const GeocoderLookupRowSchema: z.ZodType<GeocoderLookupRow> = z.object({
  address: GeoAddressSchema,
})

/** `lookups`: one row per (locale, position rounded to ~11 m) the service ANSWERED with an address. */
const defined = defineRecordKinds({
  lookups: {
    schema: GeocoderLookupRowSchema,
    database: 'settings',
    class: 'ephemeral',
    writeTrigger:
      'the geocoder asked the service for the address of a position and got one; a failed lookup and an answered "no address here" are never written',
    device: 'none',
    at: 'none',
    retention: { ttlMs: GEOCODER_CACHE_TTL_MS, from: 'write' },
    deviceRemoval: 'none',
  },
})

export type GeocoderRecordKindsMap = {
  readonly lookups: DefinedRecordKind<z.ZodType<GeocoderLookupRow>>
}

export const geocoderRecordKinds: GeocoderRecordKindsMap = defined
