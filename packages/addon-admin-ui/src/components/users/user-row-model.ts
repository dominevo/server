import type { SafeUser } from '@dominevo/types'

/** Shortest password the hub accepts on create / reset. */
export const MIN_PASSWORD_LENGTH = 8

/** Why a row's enable switch cannot be used; `null` means it can. */
export type DisableSwitchLock = 'self' | 'last-break-glass' | 'last-admin' | null

/**
 * The server refuses all three cases anyway (the self rule, `assertNotLastBreakGlass`,
 * `assertNotLastPasswordAdmin`); the row says so up front. Break-glass counts only among enabled
 * admins, and the last enabled admin that can sign in with a password is protected whatever its
 * break-glass flag says.
 */
export function disableSwitchLock(
  user: SafeUser,
  users: readonly SafeUser[],
  currentUserId: string | undefined,
): DisableSwitchLock {
  if (user.id === currentUserId) return 'self'
  if (user.disabled) return null
  const others = users.filter((u) => u.id !== user.id && !u.disabled)
  if (user.breakGlass && !others.some((u) => u.breakGlass && u.isAdmin)) return 'last-break-glass'
  if (user.isAdmin && user.hasPassword && !others.some((u) => u.isAdmin && u.hasPassword)) {
    return 'last-admin'
  }
  return null
}

/** What the person is called in the table: the display name, else the username. */
export function userLabel(user: Pick<SafeUser, 'username' | 'displayName'>): string {
  const name = user.displayName?.trim()
  return name !== undefined && name !== '' ? name : user.username
}

export interface CreateDraft {
  readonly username: string
  readonly password: string
  readonly isAdmin: boolean
  readonly email: string
  readonly displayName: string
  readonly forIdpLinking: boolean
}

export type CreateUserPayload = {
  readonly username: string
  readonly password?: string
  readonly forIdpLinking?: boolean
  readonly email?: string
  readonly displayName?: string
  readonly isAdmin: boolean
}

/** True when the create form holds what the server needs. */
export function createDraftReady(draft: CreateDraft): boolean {
  if (draft.username.trim() === '') return false
  return draft.forIdpLinking || draft.password.length >= MIN_PASSWORD_LENGTH
}

/** An account with no password is never an administrator (the server refuses it). */
export function createInput(draft: CreateDraft): CreateUserPayload {
  const email = draft.email.trim()
  const displayName = draft.displayName.trim()
  return {
    username: draft.username.trim(),
    ...(draft.forIdpLinking ? { forIdpLinking: true } : { password: draft.password }),
    ...(email !== '' ? { email } : {}),
    ...(displayName !== '' ? { displayName } : {}),
    isAdmin: draft.forIdpLinking ? false : draft.isAdmin,
  }
}

export type ProfilePatch = {
  readonly id: string
  readonly email?: string | null
  readonly displayName?: string | null
}

/** The `setUserProfile` input for an edit, or `null` when neither field changed. */
export function profilePatch(
  user: Pick<SafeUser, 'id' | 'email' | 'displayName'>,
  email: string,
  displayName: string,
): ProfilePatch | null {
  const nextEmail = email.trim() === '' ? null : email.trim()
  const nextName = displayName.trim() === '' ? null : displayName.trim()
  const emailChanged = nextEmail !== (user.email ?? null)
  const nameChanged = nextName !== (user.displayName ?? null)
  if (!emailChanged && !nameChanged) return null
  return {
    id: user.id,
    ...(emailChanged ? { email: nextEmail } : {}),
    ...(nameChanged ? { displayName: nextName } : {}),
  }
}

/**
 * Who the break-glass role can move to: an enabled administrator that holds a password, other than
 * the current holder. Same rule the hub enforces (`system.user-break-glass-target-ineligible`).
 */
export function breakGlassTargets(users: readonly SafeUser[]): readonly SafeUser[] {
  return users.filter((u) => u.isAdmin && u.hasPassword && !u.disabled && !u.breakGlass)
}
