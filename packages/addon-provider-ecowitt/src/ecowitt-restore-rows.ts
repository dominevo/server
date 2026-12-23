import { type SavedDevice, userError } from '@dominevo/types'
import type { GatewayRowRef } from './ecowitt-integration-devices.js'

/**
 * The rows the provider remembers after one more restore pass. A row held back for an unread
 * config comes back later as a pass of its own: the rows of the passes before it stay, and a
 * row seen again is replaced by its newer copy.
 */
export function mergeRestorePass(
  prior: readonly SavedDevice[],
  pass: readonly SavedDevice[],
): readonly SavedDevice[] {
  const passIds = new Set(pass.map((saved) => saved.id))
  return [...prior.filter((saved) => !passIds.has(saved.id)), ...pass]
}

/**
 * The Gateway row that is persisted but held back from the restore (its config did not read), or
 * `null`. Adopting a Gateway must not create a second one while the first waits for its retry.
 */
export function findPendingGateway(
  stableId: string,
  heldBack: readonly SavedDevice[],
): GatewayRowRef | null {
  const hit = heldBack.find((row) => row.stableId === stableId)
  return hit === undefined ? null : { id: hit.id, stableId: hit.stableId }
}

/** The refusal of an adoption while the Gateway is saved but still being restored. */
export function gatewayRestoringError(): Error {
  return userError(
    'ecowitt.gateway-restoring',
    undefined,
    'The Gateway is saved but still being restored. Try again in a moment.',
  )
}
