import type { CapCaller } from '@dominevo/types'

/**
 * Why a caller is not a person who signed in themselves; null when they are one. A device
 * credential, a share link and a token act for a person without being them.
 */
export type NotAPerson = 'no-caller' | 'device-credential' | 'not-signed-in'

export function notAPerson(caller: CapCaller | undefined): NotAPerson | null {
  if (caller === undefined || caller.userId === '') return 'no-caller'
  if (caller.deviceBinding !== undefined) return 'device-credential'
  if (caller.shareView === true || caller.viaToken === true) return 'not-signed-in'
  // The hub stamps an administrator who signed in, and gives everybody else who did a feature list. A token has neither.
  const signedIn = caller.isAdmin ? caller.interactive === true : caller.features !== undefined
  return signedIn ? null : 'not-signed-in'
}
