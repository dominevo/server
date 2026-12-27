/**
 * Which of the destinations chosen in a rule may be used for its owner NOW: the one check for the
 * calendar reminders and for every timed summary.
 *
 * Only a destination that was looked at is `ready`. One that is switched off, was deleted, or
 * belongs to somebody else while the person is not an administrator is `leftOut`. One that could
 * not be looked at (its addon is not running or did not answer), or whose owner could not be
 * checked, is `unchecked`: it stays owed and is never handed to the send door, which knows nothing
 * of who may use a target. It is never called gone either.
 */
import type { NotificationTargetsRead } from '../addon/notification-targets.js'
import type { NotificationRaiseRefusedReason } from '../capabilities/notification-send.cap.js'
import type { IScopedLogger, LogExtras } from '../interfaces/logging.js'
import { errMsg } from '../utils/err-msg.js'

/** Why a chosen destination did not get what was sent. */
export type DestinationMissReason =
  /** Its operator switched it off. */
  | 'switched-off'
  /** Every target was read and it is not among them. */
  | 'deleted'
  /** It belongs to somebody else, and the person is not an administrator. */
  | 'not-allowed'
  /** It could not be looked at: `detail` names the addons that did not answer. */
  | 'not-seen'
  /** It belongs to somebody else, and whether the person is an administrator cannot be read. */
  | 'owner-not-checked'
  /** The send door could not keep it, or gave no answer. */
  | 'not-stored'
  /** It is not known any more, or it was never its turn: `detail` says which. */
  | 'not-known'
  | Exclude<NotificationRaiseRefusedReason, 'target-disabled'>

export interface DestinationMiss {
  readonly targetId: string
  readonly reason: DestinationMissReason
  readonly detail?: string
}

export interface ChosenDestinationDeps {
  /** Every notification target as it is NOW, with the holders that could not answer. */
  readonly targets: () => Promise<NotificationTargetsRead>
  /** Whether that person is an administrator NOW. A read that failed throws. */
  readonly isAdmin: (userId: string) => Promise<boolean>
}

export interface UsableDestinations {
  readonly ready: readonly string[]
  /** To be asked again later. */
  readonly unchecked: readonly DestinationMiss[]
  readonly leftOut: readonly DestinationMiss[]
}

/** What the send door's word is called here. */
export function refusalReason(reason: NotificationRaiseRefusedReason): DestinationMissReason {
  return reason === 'target-disabled' ? 'switched-off' : reason
}

export async function usableDestinations(
  deps: ChosenDestinationDeps,
  userId: string,
  chosen: readonly string[],
): Promise<UsableDestinations> {
  if (chosen.length === 0) return { ready: [], unchecked: [], leftOut: [] }
  let read: NotificationTargetsRead
  try {
    read = await deps.targets()
  } catch (err: unknown) {
    const detail = `the targets cannot be read: ${errMsg(err)}`
    return {
      ready: [],
      unchecked: chosen.map((targetId) => ({ targetId, reason: 'not-seen', detail })),
      leftOut: [],
    }
  }
  const byId = new Map(read.targets.map((target) => [target.id, target]))
  const ofAnother = (id: string): boolean => {
    const owner = byId.get(id)?.ownerUserId
    return owner !== undefined && owner !== userId
  }
  // Asked only when it decides something, and after the targets: a person who stopped being an
  // administrator while this was prepared is not one any more.
  let admin = false
  let adminError: string | null = null
  if (chosen.some(ofAnother)) {
    try {
      admin = await deps.isAdmin(userId)
    } catch (err: unknown) {
      adminError = errMsg(err)
    }
  }
  const unread = read.unreadable
    .map((holder) => `${holder.addonId}: ${holder.error}`)
    .toSorted()
    .join('; ')
  const ready: string[] = []
  const unchecked: DestinationMiss[] = []
  const leftOut: DestinationMiss[] = []
  for (const targetId of chosen) {
    const target = byId.get(targetId)
    if (target === undefined) {
      if (read.unreadable.length === 0) leftOut.push({ targetId, reason: 'deleted' })
      else unchecked.push({ targetId, reason: 'not-seen', detail: unread })
    } else if (!target.enabled) {
      leftOut.push({ targetId, reason: 'switched-off' })
    } else if (!ofAnother(targetId) || admin) {
      ready.push(targetId)
    } else if (adminError !== null) {
      unchecked.push({ targetId, reason: 'owner-not-checked', detail: adminError })
    } else {
      leftOut.push({ targetId, reason: 'not-allowed' })
    }
  }
  return { ready, unchecked, leftOut }
}

/** Says each destination that is not used, but not one that was already said for that reason. */
export function logLeftOut(
  logger: IScopedLogger,
  what: string,
  extras: LogExtras,
  leftOut: readonly DestinationMiss[],
  known: readonly DestinationMiss[],
): void {
  for (const { targetId, reason } of leftOut) {
    if (known.some((miss) => miss.targetId === targetId && miss.reason === reason)) continue
    logger.warn(`${what}: a chosen destination is not used`, {
      ...extras,
      meta: { ...extras.meta, targetId, reason },
    })
  }
}

/** Whether two notes of who is owed say the same. */
export function sameMisses(a: readonly DestinationMiss[], b: readonly DestinationMiss[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
