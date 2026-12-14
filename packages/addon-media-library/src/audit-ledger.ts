/**
 * media-library's audit record: what the library DID, kept by the library.
 *
 * The owner writes the row at the action (D8/D11: never assembled from events),
 * the hub's `audit` cap reads it through `audit-source` (D679: one owner per
 * row set, no copy). Writing never throws and never blocks the action; an
 * accepted action that produces nothing still writes a row (D391).
 *
 * @durable class=ledger owner=media-library
 *   write="one row per library action: a scan's start and finish (with counts), an identify
 *     outcome, a trickplay / markers outcome per item, a prune, every follow sweep, a Plex or
 *     Sonarr/Radarr import run, a follow or unfollow, a rescan of a path, a pinned or cleared
 *     match, an item block change, a watchlist or watched change, a subtitle search or fetch"
 *   retention="the engine's daily sweep deletes rows older than 90 days"
 */
import { randomUUID } from 'node:crypto'
import {
  AUDIT_SYSTEM_ACTOR,
  AuditOutcomeSchema,
  type AuditRow,
  type AuditSourcePage,
  type AuditSourceQuery,
  AuditSubjectSchema,
  errMsg,
  type IScopedLogger,
  pageAuditRows,
  type RecordKindHandle,
} from '@dominevo/types'
import { defineRecordKinds } from '@dominevo/types/addon'
import { z } from 'zod'

export const MEDIA_AUDIT_SOURCE_ID = 'media-library'
const DAY_MS = 86_400_000
export const MEDIA_AUDIT_RETENTION_MS = 90 * DAY_MS
const READ_PAGE = 1_000
const READ_MAX_PAGES = 100

export const MediaAuditBodySchema = z.object({
  action: z.string().min(1),
  actorUserId: z.string().min(1),
  subject: AuditSubjectSchema.optional(),
  outcome: AuditOutcomeSchema,
  reason: z.string().optional(),
  detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
})
export type MediaAuditBody = z.infer<typeof MediaAuditBodySchema>

export const mediaLibraryRecordKinds = defineRecordKinds({
  audit: {
    schema: MediaAuditBodySchema,
    database: 'events',
    class: 'ledger',
    writeTrigger:
      'one row per library action: scans, identify and trickplay/markers outcomes, prune, follow sweeps, imports, and the operator and viewer actions on the library',
    device: 'none',
    at: 'required',
    retention: { ttlMs: MEDIA_AUDIT_RETENTION_MS, from: 'at' },
  },
})

/** What an action tells the record; the writer adds the id and the time. */
export interface AuditEvent {
  /** A stable key the UI translates (`scan-finished`, `follow`). */
  readonly action: string
  /** The user who did it; the system when nobody asked. */
  readonly actorUserId?: string
  readonly subject?: z.infer<typeof AuditSubjectSchema>
  readonly outcome: z.infer<typeof AuditOutcomeSchema>
  readonly reason?: string
  /** Short and non-secret: counts, a provider name, a path. */
  readonly detail?: Readonly<Record<string, string | number | boolean>>
}

/** Writes one row. Never rejects. */
export interface AuditWriter {
  record(event: AuditEvent): Promise<void>
}

/** For a caller built without a record (a spec of something else). */
export const NO_AUDIT: AuditWriter = { record: async () => {} }

export interface AuditWriterDeps {
  readonly kind: RecordKindHandle<MediaAuditBody>
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly newId?: () => string
}

export function createAuditWriter(deps: AuditWriterDeps): AuditWriter {
  const newId = deps.newId ?? randomUUID
  return {
    record: async (event) => {
      try {
        const body: MediaAuditBody = {
          action: event.action,
          actorUserId: event.actorUserId ?? AUDIT_SYSTEM_ACTOR,
          outcome: event.outcome,
          ...(event.subject !== undefined ? { subject: event.subject } : {}),
          ...(event.reason !== undefined ? { reason: event.reason } : {}),
          ...(event.detail !== undefined ? { detail: { ...event.detail } } : {}),
        }
        await deps.kind.put({ id: newId(), at: deps.now(), data: body })
      } catch (error: unknown) {
        // The row is lost, the action is not: say so loudly, never throw.
        deps.logger.error('audit row not written', {
          meta: { action: event.action, outcome: event.outcome, error: errMsg(error) },
        })
      }
    },
  }
}

/** The rows in `[since, until]`, as the audit shape. Throws when the store cannot be read (the aggregator names it). */
async function readWindow(
  kind: RecordKindHandle<MediaAuditBody>,
  window: { readonly since?: number; readonly until?: number },
): Promise<AuditRow[]> {
  const out: AuditRow[] = []
  let cursor: string | undefined
  for (let page = 0; page < READ_MAX_PAGES; page += 1) {
    const answer = await kind.query({
      limit: READ_PAGE,
      ...(window.since !== undefined ? { atFrom: window.since } : {}),
      ...(window.until !== undefined ? { atTo: window.until } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
    })
    for (const row of answer.records) {
      out.push({
        id: row.id,
        at: row.at ?? 0,
        source: MEDIA_AUDIT_SOURCE_ID,
        action: row.data.action,
        actorUserId: row.data.actorUserId,
        outcome: row.data.outcome,
        ...(row.data.subject !== undefined ? { subject: row.data.subject } : {}),
        ...(row.data.reason !== undefined ? { reason: row.data.reason } : {}),
        ...(row.data.detail !== undefined ? { detail: row.data.detail } : {}),
      })
    }
    if (answer.nextCursor === null) return out
    cursor = answer.nextCursor
  }
  throw new Error(`the audit record holds more than ${READ_MAX_PAGES * READ_PAGE} rows`)
}

export async function listMediaAudit(
  kind: RecordKindHandle<MediaAuditBody>,
  query: AuditSourceQuery,
): Promise<AuditSourcePage> {
  const rows = await readWindow(kind, {
    ...(query.since !== undefined ? { since: query.since } : {}),
    ...(query.until !== undefined ? { until: query.until } : {}),
  })
  return pageAuditRows(rows, query)
}
