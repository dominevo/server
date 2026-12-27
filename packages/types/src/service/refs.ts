/**
 * What a reader names and what it is answered (planning#1662). A ref holds ids only: a name is
 * resolved when it is drawn, so nothing stored goes out of date.
 */
import { z } from 'zod'
import { ReadingQuantitySchema } from '../units/quantity.js'
import { SERVICE_ACTION_ARGS_MAX, SERVICE_LIST_ROWS_MAX } from './declaration.js'

/** The most values one read names: the bound of a widget's own read. */
export const SERVICE_READ_BATCH_MAX = 32
/** The most characters of one text, in a value or in a row; a longer one is cut. */
export const SERVICE_TEXT_MAX = 500
/** The most bytes the rows of one list take, as JSON. */
export const SERVICE_LIST_BYTES_MAX = 64 * 1024

const IdSchema = z.string().min(1).max(200)

export const ServiceScalarSchema = z.union([
  z.string().max(SERVICE_TEXT_MAX),
  z.number(),
  z.boolean(),
])
export type ServiceScalar = z.infer<typeof ServiceScalarSchema>

/** Plain JSON scalars, so a ref can be stored, compared and sent anywhere as it is. */
export const ServiceArgsSchema = z
  .record(z.string().min(1).max(64), ServiceScalarSchema)
  .refine((args) => Object.keys(args).length <= SERVICE_ACTION_ARGS_MAX, {
    message: 'too many arguments',
  })
export type ServiceArgs = z.infer<typeof ServiceArgsSchema>

export const ServiceValueRefSchema = z.object({
  service: IdSchema,
  /** Absent: the service has no items, or every item together where it offers that. */
  item: IdSchema.optional(),
  value: IdSchema,
  args: ServiceArgsSchema.optional(),
})
export type ServiceValueRef = z.infer<typeof ServiceValueRefSchema>

export const ServiceListRefSchema = z.object({
  service: IdSchema,
  item: IdSchema.optional(),
  list: IdSchema,
  args: ServiceArgsSchema.optional(),
  /** Fewer rows than the list declares. */
  limit: z.number().int().min(1).max(SERVICE_LIST_ROWS_MAX).optional(),
})
export type ServiceListRef = z.infer<typeof ServiceListRefSchema>

/** Why there is no value. `null` and a reason, never `0` (D393); each one is "not known". */
export const ServiceReasonSchema = z.enum([
  /** The service or the item is unknown to the hub, or not this caller's: one answer for both. */
  'not-visible',
  /** The ref names no value of the service, an argument it does not take, or no item. */
  'no-binding',
  /** The service has nothing to say now. */
  'no-value',
  /** The read itself failed. */
  'read-failed',
  /** The item was there and somebody removed it. */
  'item-removed',
  /** The last answer is too old to be believed. */
  'expired',
])
export type ServiceReason = z.infer<typeof ServiceReasonSchema>

/** How old an answer is, and how long it is worth keeping. */
export const ServiceFreshnessSchema = z.object({
  /** When the service obtained it. */
  asOfMs: z.number().nullable(),
  /** A refresh was due then and failed: this is the last known. */
  staleSinceMs: z.number().optional(),
  /** Before this a new read tells nothing new. */
  freshUntilMs: z.number().nullable(),
})
export type ServiceFreshness = z.infer<typeof ServiceFreshnessSchema>

export const ServiceValueAnswerSchema = ServiceFreshnessSchema.extend({
  /** A number is in its quantity's BASE unit; `null` = not known (see `reason`). */
  value: ServiceScalarSchema.nullable(),
  quantity: ReadingQuantitySchema.nullable(),
  /** The unit (`''` = none) and precision (`null` = auto) to draw `value` in; `null` when unread. */
  display: z.object({ unit: z.string(), precision: z.number().int().nullable() }).nullable(),
  reason: ServiceReasonSchema.optional(),
})
export type ServiceValueAnswer = z.infer<typeof ServiceValueAnswerSchema>

export const ServiceRowSchema = z.record(z.string(), ServiceScalarSchema.nullable())
export type ServiceRow = z.infer<typeof ServiceRowSchema>

export const ServiceListAnswerSchema = ServiceFreshnessSchema.extend({
  /** `null` = not known (see `reason`); an empty list = there are none. */
  rows: z.array(ServiceRowSchema).max(SERVICE_LIST_ROWS_MAX).nullable(),
  /** The last rows were left out because all of them together are too large to send. */
  truncated: z.literal(true).optional(),
  reason: ServiceReasonSchema.optional(),
})
export type ServiceListAnswer = z.infer<typeof ServiceListAnswerSchema>
