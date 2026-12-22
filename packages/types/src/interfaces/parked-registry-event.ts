/**
 * Parked-object registry event ledger: one durable row per thing the registry
 * decided about a parked entry (D1210, extending the D409 ledger family).
 *
 * The registry used to leave its past only in INFO/DEBUG log lines, and the
 * log ring keeps under an hour of fleet traffic, so "why did this zone read
 * free at 03:12" could not be answered by the next morning. A row is written
 * where the line is (the line stays): per retirement, per promotion, per
 * absorbed promotion, per departure-strike sweep summary, and, coalesced, per
 * armed strike and per confirmation look.
 *
 * MEASUREMENT ONLY. Nothing gates on it; an append failure never reaches the
 * registry.
 */
import { z } from 'zod'

/** Row-count ceiling, oldest first (not an age clock: a quiet fleet keeps more history). */
export const MAX_PARKED_REGISTRY_EVENT_RECORDS = 20000

/** A coalescing window for the kinds that can repeat on one entry: one row per entry and kind per window. */
export const PARKED_REGISTRY_EVENT_COALESCE_MS = 60_000

export const ParkedRegistryEventKindSchema = z.enum([
  'promoted',
  'retired',
  'departure-strikes',
  'strike-armed',
  'confirmation-look',
  'promotion-absorbed',
])
export type ParkedRegistryEventKind = z.infer<typeof ParkedRegistryEventKindSchema>

export const ParkedRegistryEventRecordSchema = z.object({
  id: z.string(),
  /** Epoch ms the registry decided it. */
  at: z.number(),
  deviceId: z.number(),
  kind: ParkedRegistryEventKindSchema,
  entryId: z.string().nullable(),
  className: z.string().nullable(),
  /** Retirement: which independent confirmation fired. */
  cause: z.string().nullable(),
  /** Retirement: `departed`, `ttl` or `ttl-unproven`. */
  reason: z.string().nullable(),
  absentReads: z.number().nullable(),
  strikeAgeMs: z.number().nullable(),
  parkedForMs: z.number().nullable(),
  /** A strike: `departing-read` or `witnessed-movement`. */
  armedBy: z.string().nullable(),
  /** A confirmation look: what the runner answered. */
  look: z.enum(['answered', 'refused', 'failed']).nullable(),
  /** The facts that belong to one kind only (strike counters of a sweep, the refused track of an absorbed promotion). */
  detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
})
export type ParkedRegistryEventRecord = z.infer<typeof ParkedRegistryEventRecordSchema>

/** The row minus its `id` — the store mints that. */
export type ParkedRegistryEventDraft = Omit<ParkedRegistryEventRecord, 'id'>
