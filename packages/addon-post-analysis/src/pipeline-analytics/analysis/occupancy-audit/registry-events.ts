/**
 * The parked-registry event ledger row (D1210) as the verdicts read it. The
 * rows carry the same structured fields the registry's log lines did, so the
 * verdicts judge the same facts; the free-text `message` is a label only.
 */
import type { ParkedRegistryEventRecord } from '@dominevo/types'
import type { RegistryEvent } from './verdict.js'

/** Rows read for one audit window; a window that reaches it is reported incomplete. */
export const REGISTRY_EVENT_READ_LIMIT = 2000

export function toAuditRegistryEvent(row: ParkedRegistryEventRecord): RegistryEvent {
  return {
    kind: row.kind,
    atMs: row.at,
    entryId: row.entryId,
    className: row.className,
    cause: row.cause,
    reason: row.reason,
    absentReads: row.absentReads,
    strikeAgeMs: row.strikeAgeMs,
    parkedForMs: row.parkedForMs,
    armedBy: row.armedBy,
    look: row.look,
    message: `parked registry: ${row.kind}`,
  }
}
