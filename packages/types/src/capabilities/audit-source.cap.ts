import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * `audit-source` — collection cap: every owner that keeps a durable record of
 * what it did lists it, in ONE row shape. The hub singleton `audit` (see
 * `audit.cap.ts`) fans out to every provider and merges; nothing is copied and
 * nothing is cached, so the owner stays the only place a row lives (D679).
 *
 * ## Contract for an owner
 *
 * - **Write at the action, never from events.** The owner writes the row where
 *   the action happens; an event would be telemetry and may be dropped (D8, D11).
 * - **Writing never throws and never blocks the action.** A row that cannot be
 *   stored is logged loudly instead.
 * - **An accepted action that produces nothing still writes a row** (D391):
 *   `skipped` or `failed`, with a `reason`.
 * - **`listAudit` answers newest first**: `at` descending, ties by `id`
 *   descending. A row strictly older than `cursor` follows it.
 * - `detail` is short and holds no secret.
 */

/** What an action did. */
export const AUDIT_OUTCOMES = ['ok', 'failed', 'skipped'] as const
export const AuditOutcomeSchema = z.enum(AUDIT_OUTCOMES)
export type AuditOutcome = z.infer<typeof AuditOutcomeSchema>

/** The actor of a row nobody asked for: a timer, a boot, a sweep. */
export const AUDIT_SYSTEM_ACTOR = 'system'

/** What the action was done to. */
export const AuditSubjectSchema = z.object({
  kind: z.string().min(1),
  id: z.string().min(1),
  label: z.string().optional(),
})
export type AuditSubject = z.infer<typeof AuditSubjectSchema>

/** One audit row, as every owner answers it. */
export const AuditRowSchema = z.object({
  id: z.string().min(1),
  /** Epoch ms the action happened. */
  at: z.number(),
  /** The addon that owns the row (its addon id). */
  source: z.string().min(1),
  /** A stable key the UI translates (`scan-finished`, `admin-token-created`). */
  action: z.string().min(1),
  /** The user who did it, or `system`. */
  actorUserId: z.string().min(1),
  subject: AuditSubjectSchema.optional(),
  outcome: AuditOutcomeSchema,
  reason: z.string().optional(),
  /** Short, non-secret context: counts, a provider name, a path. */
  detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  /** Set when the row is about a device. */
  deviceId: z.number().int().positive().optional(),
})
export type AuditRow = z.infer<typeof AuditRowSchema>

/** A position in one source's order: rows strictly older than this follow. */
export const AuditCursorSchema = z.object({ at: z.number(), id: z.string() })
export type AuditCursor = z.infer<typeof AuditCursorSchema>

/** The filters every source understands. */
export const AuditFilterSchema = z.object({
  since: z.number().optional(),
  until: z.number().optional(),
  action: z.string().optional(),
  subjectKind: z.string().optional(),
  subjectId: z.string().optional(),
  outcome: AuditOutcomeSchema.optional(),
})
export type AuditFilter = z.infer<typeof AuditFilterSchema>

export const AUDIT_MAX_LIMIT = 500

export const AuditSourceQuerySchema = AuditFilterSchema.extend({
  limit: z.number().int().min(1).max(AUDIT_MAX_LIMIT),
  cursor: AuditCursorSchema.optional(),
})
export type AuditSourceQuery = z.infer<typeof AuditSourceQuerySchema>

/** `hasMore` is true when rows older than the last one returned exist. */
export const AuditSourcePageSchema = z.object({
  rows: z.array(AuditRowSchema).readonly(),
  hasMore: z.boolean(),
})
export type AuditSourcePage = z.infer<typeof AuditSourcePageSchema>

export const auditSourceCapability = {
  name: 'audit-source',
  scope: 'system',
  mode: 'collection',
  internal: true,
  methods: {
    /** The owner's rows matching the filters, newest first. Reads only. */
    listAudit: method(AuditSourceQuerySchema, AuditSourcePageSchema, { auth: 'admin' }),
  },
  /** In-process only — enumerated through `addons.listCapabilityProviders`. */
  mount: { kind: 'skip' },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.INTERNAL },
} as const satisfies CapabilityDefinition

export type IAuditSourceProvider = InferProvider<typeof auditSourceCapability>

/** Newest first: `at` descending, ties by `id` descending. */
export function compareAuditRows(a: AuditRow, b: AuditRow): number {
  if (a.at !== b.at) return b.at - a.at
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

/** True when `row` comes strictly after `cursor` in the newest-first order. */
export function isAfterAuditCursor(row: AuditRow, cursor: AuditCursor): boolean {
  if (row.at !== cursor.at) return row.at < cursor.at
  return row.id < cursor.id
}

/** True when `row` passes `filter` (the in-memory twin of what a store filters on). */
export function matchesAuditFilter(row: AuditRow, filter: AuditFilter): boolean {
  if (filter.since !== undefined && row.at < filter.since) return false
  if (filter.until !== undefined && row.at > filter.until) return false
  if (filter.action !== undefined && row.action !== filter.action) return false
  if (filter.outcome !== undefined && row.outcome !== filter.outcome) return false
  if (filter.subjectKind !== undefined && row.subject?.kind !== filter.subjectKind) return false
  if (filter.subjectId !== undefined && row.subject?.id !== filter.subjectId) return false
  return true
}

/**
 * One page of `rows` (any order) for a source that holds them in memory:
 * filtered, ordered, cut after the cursor, limited. Adapters over a store with
 * no cursor of its own use it; a store that filters in SQL does not need it.
 */
export function pageAuditRows(rows: readonly AuditRow[], query: AuditSourceQuery): AuditSourcePage {
  const matching = rows
    .filter((row) => matchesAuditFilter(row, query))
    .filter((row) => query.cursor === undefined || isAfterAuditCursor(row, query.cursor))
    .toSorted(compareAuditRows)
  return { rows: matching.slice(0, query.limit), hasMore: matching.length > query.limit }
}
