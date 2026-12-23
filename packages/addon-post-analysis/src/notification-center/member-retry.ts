/**
 * What a failed group send leaves to retry (planning#1406): the members whose push certainly never
 * left, and whether any member (of this attempt or an earlier one) got the notification.
 */
import type { GroupMemberOutcome } from '@dominevo/types'
import type { NcMemberRetry } from './outbox.js'

/** The retry a failed send leaves, or `undefined` when no member may be sent again. */
export function memberRetryOf(
  members: readonly GroupMemberOutcome[] | undefined,
  earlier: NcMemberRetry | undefined,
): NcMemberRetry | undefined {
  if (members === undefined) return undefined
  const unsent: string[] = []
  for (const member of members) {
    if (member.status === 'failed' && member.neverLeft === true) unsent.push(member.targetId)
  }
  if (unsent.length === 0) return undefined
  const reached =
    earlier?.reached === true ||
    members.some((member) => member.status === 'sent' || member.status === 'pending')
  return { members: unsent, reached }
}
