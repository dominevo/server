/**
 * The saved stays of the personal devices (D1250): one row per CLOSED stay, with the address it
 * had. A stay is computed from the position history; the row is what keeps its address, so the
 * history of a phone reads the same after the geocoder's cache is gone.
 */
import { z } from 'zod'
import { type DefinedRecordKind, defineRecordKinds, GeoAddressSchema } from '@dominevo/types'

/** How long a saved stay is kept: as long as the raw position history it was computed from. */
export const SAVED_STAY_TTL_MS: number = 365 * 24 * 60 * 60 * 1000

/** `waiting`: not asked yet. `found` and `none` are final; `failed` and `off` are asked again. */
export const SAVED_STAY_ADDRESS_STATES = ['waiting', 'found', 'none', 'failed', 'off'] as const
export type SavedStayAddressState = (typeof SAVED_STAY_ADDRESS_STATES)[number]

/** `open`: the address pass still has work to do on this row. An indexed field. */
export const SAVED_STAY_ADDRESS_WORK = ['open', 'done'] as const
export type SavedStayAddressWork = (typeof SAVED_STAY_ADDRESS_WORK)[number]

/**
 * `own`: computed from the trail of its own device. `moved`: it came from another record of the same
 * phone, whose trail this device does not have, so nothing here can compute it again.
 */
export const SAVED_STAY_ORIGINS = ['own', 'moved'] as const
export type SavedStayOrigin = (typeof SAVED_STAY_ORIGINS)[number]

/** The start of the stay is the row's `at`; everything else is here. */
export type SavedStayBody = {
  readonly endMs: number
  readonly lat: number
  readonly lon: number
  readonly fixCount: number
  /** The stay began before the first run could see: the row starts where that run did. */
  readonly startClipped: boolean
  readonly origin: SavedStayOrigin
  /** On a `moved` row only: the device it is on now, so an index can bind the moved rows to it. */
  readonly movedTo?: number | undefined
  /** On a `moved` row only: the record it came from had another owner then; administrators only. */
  readonly formerOwner?: boolean | undefined
  /** The places the centre was in when the stay was saved; null = the places did not answer. */
  readonly placeIds: string[] | null
  readonly address?: z.infer<typeof GeoAddressSchema> | undefined
  /** The language `address` is written in: the hub's when it was asked. */
  readonly addressLanguage?: string | undefined
  readonly addressState: SavedStayAddressState
  readonly addressWork: SavedStayAddressWork
  readonly attempts: number
  /** When the row was first saved: the address is asked for a bounded time from here. */
  readonly savedAt: number
}

export const SavedStayBodySchema: z.ZodType<SavedStayBody> = z.object({
  endMs: z.number(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  fixCount: z.number().int().positive(),
  startClipped: z.boolean(),
  origin: z.enum(SAVED_STAY_ORIGINS),
  movedTo: z.number().int().optional(),
  formerOwner: z.boolean().optional(),
  placeIds: z.array(z.string()).nullable(),
  address: GeoAddressSchema.optional(),
  addressLanguage: z.string().optional(),
  addressState: z.enum(SAVED_STAY_ADDRESS_STATES),
  addressWork: z.enum(SAVED_STAY_ADDRESS_WORK),
  attempts: z.number().int().nonnegative(),
  savedAt: z.number(),
})

export type PersonalDeviceStayRecordKindsMap = {
  readonly stays: DefinedRecordKind<z.ZodType<SavedStayBody>>
}

export const personalDeviceStayRecordKinds: PersonalDeviceStayRecordKindsMap = defineRecordKinds({
  stays: {
    schema: SavedStayBodySchema,
    class: 'ledger',
    database: 'events',
    writeTrigger:
      'the stays of a personal device are recomputed after a report whose trail the history took: one row per closed stay, idempotent on the device and the start; the address is written when the geocoder answers',
    device: 'required',
    at: 'required',
    indexes: [
      { name: 'address_work', fields: ['addressWork'] },
      { name: 'moved', fields: ['movedTo', 'endMs'] },
    ],
    retention: { ttlMs: SAVED_STAY_TTL_MS, from: 'at' },
    deviceRemoval: 'delete',
    transactFamily: 'personal-device-stays',
  },
})
