/**
 * `{{lockUserName}}` and `{{lockMethod}}` (planning#1234): who operated a lock and how, frozen
 * on the outbox row at enqueue and worded in the catalog's language at render. A user the lock
 * knows only by its slot reads "User 3" (planning#1683). Empty on every row that names nobody -
 * the missing-var rule - so "{{lockUserName}} opened it" never prints a guessed name.
 */
import type { DevicePrincipal, DevicePrincipalMethod } from '@dominevo/types'
import type { NcTextCatalog } from './text-catalog.js'

export interface NcOutboxLockPrincipal {
  /** Absent when the lock gave a method but no name. */
  readonly name?: string
  /** The user's slot on the lock, only when it has no name: the text says "User 3" (planning#1683). */
  readonly slot?: number
  readonly method: DevicePrincipalMethod
}

/** A slot number a person can be told; anything else (an opaque id) is not for a text. */
export function lockUserSlot(userRef: string | null): number | null {
  return userRef !== null && /^\d{1,4}$/.test(userRef) ? Number(userRef) : null
}

/** The outbox field a row freezes; nothing when the lock named nobody. */
export function frozenLockPrincipal(principal: DevicePrincipal | null | undefined): {
  readonly lockPrincipal?: NcOutboxLockPrincipal
} {
  if (principal === null || principal === undefined) return {}
  const name = principal.name?.trim() ?? ''
  const slot = lockUserSlot(principal.userRef)
  return {
    lockPrincipal: {
      ...(name.length > 0 ? { name } : slot === null ? {} : { slot }),
      method: principal.method,
    },
  }
}

export interface LockPrincipalVars {
  readonly lockUserName: string
  readonly lockMethod: string
}

/** "User 3", for a lock user nobody has named. */
export function slotName(texts: NcTextCatalog, slot: number | undefined): string {
  return slot === undefined
    ? ''
    : texts.text({ key: 'lock.user', vars: { n: String(slot) } }).trim()
}

export function lockPrincipalVars(
  texts: NcTextCatalog,
  fact: NcOutboxLockPrincipal | undefined,
): LockPrincipalVars {
  if (fact === undefined) return { lockUserName: '', lockMethod: '' }
  const key = `lock.method.${fact.method}`
  return {
    lockUserName: fact.name ?? slotName(texts, fact.slot),
    lockMethod: texts.has(key) ? texts.text({ key, vars: {} }).trim() : '',
  }
}
