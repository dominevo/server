import type { PasskeyStatus } from '@dominevo/types'

/**
 * The ONE place a passkey's standing against the hub's relying party is
 * decided. `current`: registered on / verified against this RP ID.
 * `orphaned`: bound to another RP ID, so a browser will not offer it here.
 * `unknown`: the row predates the field and has not verified since.
 */
export function passkeyStatus(rpId: string | null, currentRpId: string): PasskeyStatus {
  if (rpId === null) return 'unknown'
  return rpId === currentRpId ? 'current' : 'orphaned'
}
