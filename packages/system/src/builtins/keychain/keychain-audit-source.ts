/**
 * keychain's `audit-source` adapter: the keychain audit rows, unchanged, in the
 * common audit shape. `keychain-admin.listAudit` keeps answering from the same store.
 */
import {
  AUDIT_SYSTEM_ACTOR,
  type AuditRow,
  type AuditSourcePage,
  type AuditSourceQuery,
  type KeychainAuditEntry,
  pageAuditRows,
} from '@dominevo/types'
import { AUDIT_MAX_ROWS } from './keychain-store.js'

export const KEYCHAIN_AUDIT_SOURCE_ID = 'keychain'

const USER_ACTOR_PREFIX = 'user:'

/** `user:<id>` is a person; `addon:<id>`, `system` and `trigger-file` are the system acting. */
export function keychainAuditRow(entry: KeychainAuditEntry): AuditRow {
  const isUser = entry.actor.startsWith(USER_ACTOR_PREFIX)
  const detail: Record<string, string> = { actor: entry.actor }
  if (entry.detail !== null) detail['note'] = entry.detail
  return {
    id: entry.id,
    at: entry.at,
    source: KEYCHAIN_AUDIT_SOURCE_ID,
    action: entry.action,
    actorUserId: isUser ? entry.actor.slice(USER_ACTOR_PREFIX.length) : AUDIT_SYSTEM_ACTOR,
    ...(entry.ref !== null ? { subject: { kind: 'secret', id: entry.ref } } : {}),
    outcome: entry.action === 'reveal-refused' ? 'failed' : 'ok',
    detail,
  }
}

export async function listKeychainAuditSource(
  read: (limit: number) => Promise<readonly KeychainAuditEntry[]>,
  query: AuditSourceQuery,
): Promise<AuditSourcePage> {
  // The keychain bounds its own audit (`AUDIT_MAX_ROWS`, 90 days): the read is the whole of it.
  const entries = await read(AUDIT_MAX_ROWS)
  return pageAuditRows(entries.map(keychainAuditRow), query)
}
