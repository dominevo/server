/**
 * local-auth's `audit-source` adapter: the `auth_audit` rows, unchanged, in the
 * common audit shape. `auth.listAuthAudit` keeps answering from the same log.
 */
import {
  AUDIT_SYSTEM_ACTOR,
  type AuditRow,
  type AuditSourcePage,
  type AuditSourceQuery,
  pageAuditRows,
} from '@dominevo/types'
import type { AuthAuditLog, AuthAuditRecord } from './auth-audit-log.js'

export const AUTH_AUDIT_SOURCE_ID = 'local-auth'

/** A refused attempt is `failed`; everything else the log records is something that happened. */
function outcomeOf(action: string): AuditRow['outcome'] {
  return action.endsWith('-refused') ? 'failed' : 'ok'
}

export function authAuditRow(record: AuthAuditRecord): AuditRow {
  const detail: Record<string, string | number | boolean> = { ...record.detail }
  if (record.ip !== undefined) detail['ip'] = record.ip
  return {
    id: record.id,
    at: record.at,
    source: AUTH_AUDIT_SOURCE_ID,
    action: record.action,
    actorUserId: record.userId ?? AUDIT_SYSTEM_ACTOR,
    ...(record.credentialId !== undefined
      ? { subject: { kind: 'credential', id: record.credentialId } }
      : {}),
    outcome: outcomeOf(record.action),
    ...(Object.keys(detail).length > 0 ? { detail } : {}),
  }
}

export async function listAuthAuditSource(
  log: AuthAuditLog,
  query: AuditSourceQuery,
): Promise<AuditSourcePage> {
  const records = await log.listWindow({
    ...(query.since !== undefined ? { since: query.since } : {}),
    ...(query.until !== undefined ? { until: query.until } : {}),
  })
  return pageAuditRows(records.map(authAuditRow), query)
}
