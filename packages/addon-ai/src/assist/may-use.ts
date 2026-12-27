import { AI_ASSIST_FEATURE, type CapCaller } from '@dominevo/types'

/**
 * Who the hub's model is served to: an administrator, or a person who holds the feature.
 *
 * Asked by the provider on every method a person can reach, not only by the router: the router
 * also admits a token on a capability, category or addon scope, and a token is not a person. A
 * token carries no features; a device credential carries its person's and is refused by name.
 */
export function mayUse(caller: CapCaller): boolean {
  if (caller.deviceBinding !== undefined) return false
  return caller.isAdmin || caller.features?.includes(AI_ASSIST_FEATURE) === true
}

/**
 * {@link mayUse}, and signed in themselves: what the chats of a person looked at in their home, and
 * their yes or no to sending it away, are theirs and no token's. The hub stamps an administrator who
 * signed in; anybody else who did has a feature list, and a token has neither.
 */
export function isPersonHere(caller: CapCaller): boolean {
  if (!mayUse(caller) || caller.shareView === true || caller.viaToken === true) return false
  return !caller.isAdmin || caller.interactive === true
}
