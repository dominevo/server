/**
 * Who may read the media a notification put in the hub `artifacts` store (planning#1404).
 *
 * Always an explicit list of users: the recipients (a group's members included) plus the rule's
 * owner, for a rule with no owner as well. Never `signed-in`: that admits every device credential
 * holding the id, and a notification picture belongs to the people the notification is for.
 * Administrators read anything, so a delivery that names nobody (a global rule fanned to a shared
 * target) is reachable by administrators alone, through the placeholder user below.
 */
import type { ArtifactReadPolicy } from '@dominevo/types'

/** A user id no account can hold: the policy needs one name, and this one grants nobody. */
export const NC_ADMIN_ONLY_READER = 'notification-center:admin-only'

/** The most readers one policy carries (the hub store's bound). */
const MAX_READERS = 256

export function mediaReadPolicy(
  userIds: ReadonlyArray<string | undefined>,
): Extract<ArtifactReadPolicy, { kind: 'users' }> {
  const named = [...new Set(userIds.filter((id): id is string => id !== undefined && id !== ''))]
  return {
    kind: 'users',
    userIds: named.length === 0 ? [NC_ADMIN_ONLY_READER] : named.slice(0, MAX_READERS),
  }
}
