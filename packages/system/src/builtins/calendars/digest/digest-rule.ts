/**
 * The calendar digest rule (planning#1452): what a person chooses, and what the hub keeps with it.
 */
import {
  NcScheduleSchema,
  StoredRuleDeliverySchema,
  type NcSchedule,
  type RuleDelivery,
} from '@dominevo/types'
import { z } from 'zod'

export const DIGEST_KIND_ID = 'digest'
export const DIGEST_MIN_HORIZON_DAYS = 1
export const DIGEST_MAX_HORIZON_DAYS = 30
export const DIGEST_MAX_CALENDARS = 64
/** The send door takes one target per raise here, and a rule names at most this many. */
export const DIGEST_MAX_TARGETS = 20

const CalendarIdsSchema = z.array(z.string().min(1).max(200)).max(DIGEST_MAX_CALENDARS)

/** A digest's `config`. A key this version does not know is kept, never dropped. */
export type DigestConfig = {
  /** Only these calendars; empty or absent = every calendar but the excluded ones. */
  readonly calendars?: readonly string[] | undefined
  readonly calendarsExclude?: readonly string[] | undefined
  readonly horizonDays: number
  readonly deliverEmpty: boolean
  readonly schedule: NcSchedule
  readonly targetIds: readonly string[]
  readonly priority: number
}

export const DigestConfigSchema: z.ZodType<DigestConfig> = z.looseObject({
  calendars: CalendarIdsSchema.optional(),
  calendarsExclude: CalendarIdsSchema.optional(),
  horizonDays: z.number().int().min(DIGEST_MIN_HORIZON_DAYS).max(DIGEST_MAX_HORIZON_DAYS),
  deliverEmpty: z.boolean(),
  schedule: NcScheduleSchema,
  targetIds: z.array(z.string().min(1)).min(1).max(DIGEST_MAX_TARGETS),
  priority: z.number().int().min(1).max(5),
})

/** A window being handed over: which targets are done with, and since when it is being tried. */
export type DigestProgress = {
  readonly windowEndMs: number
  readonly firstTriedMs: number
  readonly settledTargetIds: readonly string[]
}

export type DigestRuleBody = {
  readonly ownerUserId: string
  readonly name: string
  readonly enabled: boolean
  readonly delivery?: RuleDelivery | undefined
  readonly config: Readonly<Record<string, unknown>>
  /** Grows with every change a person makes; the producer's own notes do not move it. */
  readonly rev: number
  /** The end of the last schedule window this rule is done with. */
  readonly generatedAt?: number | undefined
  readonly progress?: DigestProgress | undefined
  /** When a target last took this digest: a window with nothing to send does not move it. */
  readonly lastSentAt?: number | undefined
  /** Taken over from the notification centre: its deletion leaves `removedAt` behind. */
  readonly adopted?: boolean | undefined
  /** Deleted by its owner. Kept only on an adopted rule, so it is not handed over again. */
  readonly removedAt?: number | undefined
  readonly createdAt: number
  readonly updatedAt: number
}

export const DigestRuleBodySchema: z.ZodType<DigestRuleBody> = z.object({
  ownerUserId: z.string().min(1),
  name: z.string(),
  enabled: z.boolean(),
  delivery: StoredRuleDeliverySchema,
  config: z.record(z.string(), z.unknown()),
  rev: z.number().int().min(1),
  generatedAt: z.number().optional(),
  progress: z
    .object({
      windowEndMs: z.number(),
      firstTriedMs: z.number(),
      settledTargetIds: z.array(z.string()),
    })
    .optional(),
  lastSentAt: z.number().int().optional(),
  adopted: z.boolean().optional(),
  removedAt: z.number().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
})

export interface DigestRule extends DigestRuleBody {
  readonly id: string
}
