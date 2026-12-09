import type { NcUserGrant } from './build-entries.js'

/** The users a rule fans out to: a disabled user is notified of nothing and is left out. */
export function userGrantsOf(
  users: readonly {
    readonly id: string
    readonly isAdmin: boolean
    readonly disabled?: boolean
  }[],
): readonly NcUserGrant[] {
  return users.filter((u) => u.disabled !== true).map((u) => ({ id: u.id, isAdmin: u.isAdmin }))
}
