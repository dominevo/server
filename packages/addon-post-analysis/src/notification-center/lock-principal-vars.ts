/**
 * `{{lockUserName}}` and `{{lockMethod}}` (planning#1234): who operated a lock and how, frozen
 * on the outbox row at enqueue and worded in the catalog's language at render. Empty on every
 * row that names nobody - the missing-var rule - so "{{lockUserName}} opened it" never prints
 * a guessed name.
 */
import type { DevicePrincipal, DevicePrincipalMethod } from '@dominevo/types'
import type { NcTextCatalog } from './text-catalog.js'

export interface NcOutboxLockPrincipal {
  /** Absent when the lock gave a method but no name. */
  readonly name?: string
  readonly method: DevicePrincipalMethod
}

/** The outbox field a row freezes; nothing when the lock named nobody. */
export function frozenLockPrincipal(principal: DevicePrincipal | null | undefined): {
  readonly lockPrincipal?: NcOutboxLockPrincipal
} {
  if (principal === null || principal === undefined) return {}
  const name = principal.name?.trim()
  return {
    lockPrincipal: {
      ...(name !== undefined && name.length > 0 ? { name } : {}),
      method: principal.method,
    },
  }
}

export interface LockPrincipalVars {
  readonly lockUserName: string
  readonly lockMethod: string
}

export function lockPrincipalVars(
  texts: NcTextCatalog,
  fact: NcOutboxLockPrincipal | undefined,
): LockPrincipalVars {
  if (fact === undefined) return { lockUserName: '', lockMethod: '' }
  const key = `lock.method.${fact.method}`
  return {
    lockUserName: fact.name ?? '',
    lockMethod: texts.has(key) ? texts.text({ key, vars: {} }).trim() : '',
  }
}
