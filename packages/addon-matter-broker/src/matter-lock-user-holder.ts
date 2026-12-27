/**
 * WHO holds a user slot of a lock, as far as the lock tells (planning#1683): the unique id its
 * `GetUser` may carry, and the credential slots it lists. No value of a credential is part of it.
 *
 * It only ever proves that the person CHANGED. A slot emptied and filled again with the same
 * credential slot, on a lock that gives no unique id, reads exactly like the person before.
 */
import { z } from 'zod'
import type { LockCredential } from '@dominevo/types'

export const LockUserHolderSchema = z.object({
  uniqueId: z.number().nullable(),
  /** `kind:index` of each credential; `null` = the lock did not list them. */
  credentials: z.array(z.string()).readonly().nullable(),
})
export type LockUserHolder = z.infer<typeof LockUserHolderSchema>

export function lockUserHolder(
  uniqueId: number | null,
  credentials: readonly LockCredential[] | null,
): LockUserHolder {
  return {
    uniqueId,
    credentials: credentials === null ? null : credentials.map((c) => `${c.kind}:${c.index}`),
  }
}

/** `before` and `now` cannot be the same person. In doubt about the credentials, it is not. */
export function holderChanged(before: LockUserHolder, now: LockUserHolder): boolean {
  if (before.uniqueId !== null && now.uniqueId !== null) return before.uniqueId !== now.uniqueId
  if (before.credentials === null || before.credentials.length === 0) return false
  if (now.credentials === null) return false
  const held = new Set(now.credentials)
  return !before.credentials.some((credential) => held.has(credential))
}

/** What is known after `now` was read of the same person: a later read may say less. */
export function holderKnown(before: LockUserHolder | null, now: LockUserHolder): LockUserHolder {
  return {
    uniqueId: now.uniqueId ?? before?.uniqueId ?? null,
    credentials: now.credentials ?? before?.credentials ?? null,
  }
}
