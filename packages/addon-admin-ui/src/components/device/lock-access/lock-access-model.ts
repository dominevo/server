/**
 * The pure half of a lock's Access tab (planning#1234): who may see the tab, how a
 * user and its credentials read, and what each refusal of the `lock-credentials` cap
 * says. Strings are i18n KEYS so a spec pins the mapping without a translator.
 */
import type {
  LockCredentialKind,
  LockCredentialsChangeResult,
  LockCredentialsRefreshResult,
  LockCredentialsRefusal,
  LockUser,
} from '@dominevo/types'

export const LOCK_ACCESS_TAB_ID = 'access'
export const LOCK_CREDENTIALS_CAP = 'lock-credentials'

/** Mirrors `setCredential.pin` in `lock-credentials.cap.ts` (a spec pins the parity). */
export const PIN_PATTERN = /^\d{4,10}$/
/** Mirrors `UserNameSchema` (`.max(10)`) in `lock-credentials.cap.ts`. */
export const USER_NAME_MAX = 10

interface BindingLike {
  readonly capName: string
}

/** True only once the bindings ANSWERED and name the cap; an unanswered read is not a binding (D315). */
export function hasLockCredentialsBinding(entries: readonly BindingLike[] | undefined): boolean {
  return entries !== undefined && entries.some((e) => e.capName === LOCK_CREDENTIALS_CAP)
}

/** The Access tab: admins only, the cap present in the registry AND bound to this device. */
export function lockAccessTabVisible(input: {
  readonly isAdmin: boolean
  readonly presence: 'pending' | 'present' | 'absent' | 'unknown'
  readonly entries: readonly BindingLike[] | undefined
}): boolean {
  return input.isAdmin && input.presence === 'present' && hasLockCredentialsBinding(input.entries)
}

export type PinProblem = 'not-digits' | 'length'

/** `null` = acceptable. Never echoes the value. */
export function pinProblem(pin: string): PinProblem | null {
  if (PIN_PATTERN.test(pin)) return null
  return /^\d*$/.test(pin) ? 'length' : 'not-digits'
}

export type NameProblem = 'empty' | 'too-long'

export function userNameProblem(raw: string): NameProblem | null {
  const name = raw.trim()
  if (name.length === 0) return 'empty'
  return name.length > USER_NAME_MAX ? 'too-long' : null
}

/** A user the lock holds without a name reads "User N" (the slot). */
export type UserLabel =
  | { readonly kind: 'named'; readonly name: string }
  | { readonly kind: 'slot'; readonly userIndex: number }

export function userLabel(user: Pick<LockUser, 'name' | 'userIndex'>): UserLabel {
  return user.name === null || user.name.trim() === ''
    ? { kind: 'slot', userIndex: user.userIndex }
    : { kind: 'named', name: user.name }
}

export const CREDENTIAL_KIND_KEY: Readonly<Record<LockCredentialKind, string>> = {
  pin: 'lockAccess.kind.pin',
  rfid: 'lockAccess.kind.rfid',
  fingerprint: 'lockAccess.kind.fingerprint',
  fingervein: 'lockAccess.kind.fingervein',
  face: 'lockAccess.kind.face',
}

export type RefreshedState =
  | { readonly kind: 'never' }
  | { readonly kind: 'at'; readonly at: number }

export function refreshedState(refreshedAt: number | null): RefreshedState {
  return refreshedAt === null ? { kind: 'never' } : { kind: 'at', at: refreshedAt }
}

export interface RefusalMessage {
  readonly key: string
  readonly values: { readonly code?: number }
}

const REFUSAL_KEY: Readonly<Record<LockCredentialsRefusal, string>> = {
  unsupported: 'lockAccess.refusal.unsupported',
  'read-only': 'lockAccess.refusal.readOnly',
  'not-found': 'lockAccess.refusal.notFound',
  'refresh-first': 'lockAccess.refusal.refreshFirst',
  'no-free-slot': 'lockAccess.refusal.noFreeSlot',
  'stale-table': 'lockAccess.refusal.staleTable',
  rejected: 'lockAccess.refusal.rejected',
}

/** The lock's code is carried only by `rejected`, and only when it gave one. */
export function refusalMessage(
  reason: LockCredentialsRefusal,
  code: number | null,
): RefusalMessage {
  if (reason === 'rejected' && code !== null) {
    return { key: 'lockAccess.refusal.rejectedCode', values: { code } }
  }
  return { key: REFUSAL_KEY[reason], values: {} }
}

/** A refusal the operator fixes by reading the table again: the message comes with the button. */
export function refusalNeedsRefresh(reason: LockCredentialsRefusal): boolean {
  return reason === 'stale-table' || reason === 'refresh-first'
}

export type ChangeOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly message: RefusalMessage
      readonly offerRefresh: boolean
    }

/** One answer for the five change methods and `refreshUsers`. */
export function changeOutcome(
  result: LockCredentialsChangeResult | LockCredentialsRefreshResult,
): ChangeOutcome {
  if (result.ok) return { ok: true }
  return {
    ok: false,
    message: refusalMessage(result.reason, result.code),
    offerRefresh: refusalNeedsRefresh(result.reason),
  }
}
