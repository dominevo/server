/**
 * The pure half of naming a lock's users (planning#1683): the name a row shows, when the user
 * last operated the lock, and what the "who is this" dialog sends.
 *
 * A name Dominevo keeps wins over the lock's own; a user with neither reads "User N". "Never
 * seen" is said only by a history that ANSWERED and was read to its end (D315): a failed or a
 * partial read is "not known".
 */
import type {
  DevicePrincipalMethod,
  LockOperation,
  LockPrincipalSummary,
  LockUser,
  LockUserAssignment,
  LockUserNaming,
} from '@dominevo/types'
import { type UserLabel, userLabel } from './lock-access-model'

/** Mirrors `LockUserAssignmentSchema` in `lock-credentials.cap.ts` (a spec pins the parity). */
export const PERSON_NAME_MAX = 60

/** The answer of the names read; anything but `ready` claims nothing about who is unnamed. */
export type NamesRead =
  | { readonly status: 'pending' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly names: readonly LockUserNaming[] }

export function namingOf(names: NamesRead, userIndex: number): LockUserNaming | null {
  if (names.status !== 'ready') return null
  return names.names.find((n) => n.userIndex === userIndex) ?? null
}

/** Dominevo's name, else the lock's, else the slot. */
export function personLabel(
  user: Pick<LockUser, 'name' | 'userIndex'>,
  names: NamesRead,
): UserLabel {
  const given = namingOf(names, user.userIndex)?.name?.trim() ?? ''
  return given === '' ? userLabel(user) : { kind: 'named', name: given }
}

/** How many users nobody has named yet; `0` while the names are not known. */
export function unnamedCount(
  users: readonly Pick<LockUser, 'name' | 'userIndex'>[],
  names: NamesRead,
): number {
  if (names.status !== 'ready') return 0
  return users.filter((u) => personLabel(u, names).kind === 'slot').length
}

export type ActivityRead =
  | { readonly status: 'pending' }
  | { readonly status: 'error' }
  | {
      readonly status: 'ready'
      readonly principals: readonly LockPrincipalSummary[]
      /** `false` = the history was longer than the read; absence proves nothing. */
      readonly complete: boolean
    }

export type UserActivity =
  | { readonly kind: 'pending' }
  | { readonly kind: 'seen'; readonly at: number; readonly method: DevicePrincipalMethod }
  | { readonly kind: 'never' }
  | { readonly kind: 'unknown' }

/**
 * When a user last operated the lock. `latest` is the operation on the live slice: it names the
 * user the moment the lock reports it, before the history has stored it.
 */
export function userActivity(
  userIndex: number,
  read: ActivityRead,
  latest: LockOperation | null,
): UserActivity {
  const ref = String(userIndex)
  const stored =
    read.status === 'ready' ? read.principals.find((p) => p.userRef === ref) : undefined
  const live = latest?.principal?.userRef === ref ? latest : null
  if (live !== null && live.principal !== null && live.at >= (stored?.lastAt ?? 0)) {
    return { kind: 'seen', at: live.at, method: live.principal.method }
  }
  if (stored !== undefined) return { kind: 'seen', at: stored.lastAt, method: stored.method }
  if (read.status === 'pending') return { kind: 'pending' }
  return read.status === 'ready' && read.complete ? { kind: 'never' } : { kind: 'unknown' }
}

/** The user seen last, so a person who just opened the lock finds the row. */
export function latestUserIndex(
  users: readonly Pick<LockUser, 'userIndex'>[],
  read: ActivityRead,
  latest: LockOperation | null,
): number | null {
  let best: { readonly userIndex: number; readonly at: number } | null = null
  for (const { userIndex } of users) {
    const activity = userActivity(userIndex, read, latest)
    if (activity.kind === 'seen' && (best === null || activity.at > best.at)) {
      best = { userIndex, at: activity.at }
    }
  }
  return best?.userIndex ?? null
}

/** The clock time a person recognises ("19:19"); the day too when it was not today. */
export function activityTime(at: number, now: number, locale: string): string {
  const when = new Date(at)
  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }
  return when.toDateString() === new Date(now).toDateString()
    ? new Intl.DateTimeFormat(locale, time).format(when)
    : new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...time }).format(when)
}

/** The dialog's choice: an account's id, a typed name, or nothing picked yet. */
export type NameChoice =
  | { readonly kind: 'none' }
  | { readonly kind: 'account'; readonly accountId: string }
  | { readonly kind: 'name'; readonly text: string }

export function choiceOf(assignment: LockUserAssignment | null): NameChoice {
  if (assignment === null) return { kind: 'none' }
  return assignment.kind === 'account'
    ? { kind: 'account', accountId: assignment.accountId }
    : { kind: 'name', text: assignment.name }
}

/** What the choice saves; `null` while it is not a name yet. */
export function assignmentOf(choice: NameChoice): LockUserAssignment | null {
  if (choice.kind === 'account') return { kind: 'account', accountId: choice.accountId }
  if (choice.kind === 'none') return null
  const name = choice.text.trim()
  return name === '' || name.length > PERSON_NAME_MAX ? null : { kind: 'name', name }
}
