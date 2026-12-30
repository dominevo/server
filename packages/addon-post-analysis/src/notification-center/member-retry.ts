/**
 * What a group send leaves to retry (planning#1406): the members whose push certainly never left,
 * whether any member (of this or an earlier attempt) got the notification, and whether every other
 * member did, which decides if a finished retry covers another rule's row (planning#1481).
 */
import type { GroupMemberOutcome } from '@dominevo/types'
import type { NcMemberRetry } from './outbox.js'

/** Members that count toward "delivered everywhere" without being named for the retry. */
function settledElsewhere(member: GroupMemberOutcome, isRetry: boolean): boolean {
  if (member.status === 'sent') return true
  return (
    member.status === 'skipped' &&
    (member.reason === 'escalation-not-needed' ||
      // Their person stopped the camera: nothing is owed to them (planning#1504).
      member.reason === 'stopped' ||
      (isRetry && member.reason === 'already-delivered'))
  )
}

/** The retry a send leaves, or `undefined` when no member may be sent again. */
export function memberRetryOf(
  members: readonly GroupMemberOutcome[] | undefined,
  earlier: NcMemberRetry | undefined,
): NcMemberRetry | undefined {
  if (members === undefined) return undefined
  const unsent = new Set<string>()
  for (const member of members) {
    if (member.status === 'failed' && member.neverLeft === true) unsent.add(member.targetId)
  }
  if (unsent.size === 0) return undefined
  const reached =
    earlier?.reached === true ||
    members.some((member) => member.status === 'sent' || member.status === 'pending')
  const clean =
    (earlier?.clean ?? true) &&
    members.every(
      (member) => unsent.has(member.targetId) || settledElsewhere(member, earlier !== undefined),
    )
  if (earlier?.waited === undefined) return { members: [...unsent], reached, clean }
  const unreached = joinReasons(earlier.unreached, finalFailures(members, [...unsent]))
  return {
    members: [...unsent],
    reached,
    clean,
    waited: earlier.waited,
    ...(unreached === undefined ? {} : { unreached }),
  }
}

/** `member: why` of the members that failed for good, `except` those that are sent to again. */
function finalFailures(
  members: readonly GroupMemberOutcome[],
  except: readonly string[],
): string | undefined {
  const failed = members.filter(
    (member) => member.status === 'failed' && !except.includes(member.targetId),
  )
  const text = describeUnreached(
    members,
    failed.map((member) => member.targetId),
  )
  return text === '' ? undefined : text
}

/** What two rounds of a send left unreached, as one text. */
export function joinReasons(
  first: string | undefined,
  second: string | undefined,
): string | undefined {
  const both = [first, second].filter((text) => text !== undefined && text !== '')
  return both.length === 0 ? undefined : both.join('; ')
}

/** The members of a send that got it, or may have. */
export function toldIn(members: readonly GroupMemberOutcome[] | undefined): readonly string[] {
  return (members ?? [])
    .filter((member) => member.status === 'sent' || member.status === 'pending')
    .map((member) => member.targetId)
}

/**
 * The waiting members the group did not already leave out for a reason of its own. A member it was
 * only told not to send to answers `already-delivered`, which says nothing of the next round.
 */
export function stillWaiting(
  members: readonly GroupMemberOutcome[],
  waiting: readonly string[],
): readonly string[] {
  return waiting.filter((id) => {
    const outcome = members.find((member) => member.targetId === id)
    return outcome?.status !== 'skipped' || outcome.reason === 'already-delivered'
  })
}

/**
 * What a send to the members that do not wait for the footage leaves: the members that do, and those
 * of this send that never left (D1334).
 */
export function waitingRetryOf(
  members: readonly GroupMemberOutcome[],
  sentTo: readonly string[],
  waiting: readonly string[],
): NcMemberRetry {
  const mine = members.filter((member) => sentTo.includes(member.targetId))
  const neverLeft = (member: GroupMemberOutcome): boolean =>
    member.status === 'failed' && member.neverLeft === true
  const again = mine.filter(neverLeft).map((member) => member.targetId)
  const unreached = finalFailures(mine, again)
  return {
    members: [...waiting, ...again],
    waited: waiting,
    ...(unreached === undefined ? {} : { unreached }),
    reached: mine.some((member) => member.status === 'sent' || member.status === 'pending'),
    clean: mine.every((member) => neverLeft(member) || settledElsewhere(member, false)),
  }
}

/** `member: why` for each of `ids` that this send did not deliver; empty when all were sent. */
export function describeUnreached(
  members: readonly GroupMemberOutcome[],
  ids: readonly string[],
): string {
  const lines: string[] = []
  for (const id of ids) {
    const outcome = members.find((member) => member.targetId === id)
    if (outcome?.status === 'sent' || outcome?.status === 'pending') continue
    if (outcome?.status === 'skipped' && outcome.reason === 'stopped') continue
    if (outcome === undefined) lines.push(`${id}: no outcome`)
    else if (outcome.status === 'failed') lines.push(`${id}: ${outcome.error}`)
    else if (outcome.status === 'skipped') lines.push(`${id}: skipped (${outcome.reason})`)
  }
  return lines.join('; ')
}

/** How a retry pass that left nothing to retry ended. */
export interface SettledRetry {
  /** Every member now got it, so the row covers another rule's row. */
  readonly delivered: boolean
  /** The named members that were not delivered, with why; absent when all were. */
  readonly unreached?: string
}

export function settledRetry(
  members: readonly GroupMemberOutcome[],
  earlier: NcMemberRetry,
): SettledRetry {
  // A member that waited is sent to for the first time here: the group leaving it out is its policy,
  // as in a send of one round, not a phone that could not be reached.
  const leftOut = (id: string): boolean =>
    earlier.waited?.includes(id) === true &&
    members.find((member) => member.targetId === id)?.status === 'skipped'
  const text = describeUnreached(
    members,
    earlier.members.filter((id) => !leftOut(id)),
  )
  const allSent = earlier.members.every((id) => {
    const outcome = members.find((member) => member.targetId === id)
    return (
      outcome?.status === 'sent' || (outcome?.status === 'skipped' && outcome.reason === 'stopped')
    )
  })
  return {
    delivered: allSent && earlier.clean,
    ...(text === '' ? {} : { unreached: text }),
  }
}
