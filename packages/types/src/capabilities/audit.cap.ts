import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import {
  AUDIT_MAX_LIMIT,
  AuditCursorSchema,
  AuditFilterSchema,
  AuditRowSchema,
} from './audit-source.cap.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * `audit` — the hub singleton that reads every `audit-source` provider as one
 * record. It owns no rows: it asks each owner, merges by `at`, and says which
 * owner did not answer (D3, D315, D393).
 *
 * Paging is a cursor PER SOURCE. A source absent from `nextCursor` has nothing
 * older; `null` means "from the newest, still active" (the source had rows but
 * none made this page). An unanswered source keeps its cursor so the next page
 * asks it again.
 */

export const AuditListInputSchema = AuditFilterSchema.extend({
  /** Only this owner's rows (its addon id). */
  source: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(AUDIT_MAX_LIMIT).optional(),
  /** The `nextCursor` of the previous page. */
  cursor: z.record(z.string(), AuditCursorSchema.nullable()).optional(),
})
export type AuditListInput = z.infer<typeof AuditListInputSchema>

/** A source that did not answer, and why. */
export const AuditUnansweredSchema = z.object({
  source: z.string(),
  reason: z.string(),
})
export type AuditUnanswered = z.infer<typeof AuditUnansweredSchema>

export const AuditListResultSchema = z.object({
  rows: z.array(AuditRowSchema).readonly(),
  /** `null` when no source has older rows. */
  nextCursor: z.record(z.string(), AuditCursorSchema.nullable()).nullable(),
  /** Never an empty list standing in for an unknown one. */
  unanswered: z.array(AuditUnansweredSchema).readonly(),
})
export type AuditListResult = z.infer<typeof AuditListResultSchema>

export const auditCapability = {
  name: 'audit',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** Every owner's audit rows, newest first. */
    list: method(AuditListInputSchema, AuditListResultSchema, { auth: 'admin' }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition

export type IAuditProvider = InferProvider<typeof auditCapability>
