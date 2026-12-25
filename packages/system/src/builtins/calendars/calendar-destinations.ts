/**
 * Which of the chosen destinations may still be used for a person NOW, for reminders and digests
 * alike: one that was deleted or disabled, or that belongs to somebody else while the person is
 * not an administrator, is left out and logged. A read that failed, or did not reach every addon
 * that holds targets, drops nothing it did not see: those are named in `unseen`, and the send door
 * calling one unknown is then no proof that it is gone.
 */
import type { IScopedLogger, NotificationTargetsRead } from '@dominevo/types'
import { messageOf } from './calendars-write-access.js'

export interface CalendarDestinationDeps {
  /** Every notification target as it is NOW, with the holders that could not answer. */
  readonly targets: () => Promise<NotificationTargetsRead>
  /** Whether that person is an administrator NOW. A read that failed throws. */
  readonly isAdmin: (userId: string) => Promise<boolean>
  readonly logger: IScopedLogger
}

export interface CalendarDestinationsAsk {
  /** What is being sent, for the log: `calendar reminder`, `calendar digest`. */
  readonly what: string
  readonly userId: string
  readonly chosen: readonly string[]
  /** What names this send in the log. */
  readonly meta: Readonly<Record<string, unknown>>
}

export interface UsableDestinations {
  readonly ids: readonly string[]
  /** Those of `ids` that could not be looked at. */
  readonly unseen: ReadonlySet<string>
  /** Why they could not; empty while there are none. */
  readonly unseenWhy: string
}

export async function usableDestinations(
  deps: CalendarDestinationDeps,
  ask: CalendarDestinationsAsk,
): Promise<UsableDestinations> {
  const { what, userId, chosen, meta } = ask
  if (chosen.length === 0) return { ids: [], unseen: new Set(), unseenWhy: '' }
  let read: NotificationTargetsRead
  try {
    read = await deps.targets()
  } catch (err: unknown) {
    deps.logger.warn(`${what} destinations not checked: the targets cannot be read`, {
      meta: { ...meta, userId, error: messageOf(err) },
    })
    return {
      ids: [...chosen],
      unseen: new Set(chosen),
      unseenWhy: `the targets cannot be read: ${messageOf(err)}`,
    }
  }
  const byId = new Map(read.targets.map((target) => [target.id, target]))
  const ofOthers = chosen.some((id) => {
    const owner = byId.get(id)?.ownerUserId
    return owner !== undefined && owner !== userId
  })
  let admin: boolean | null = null
  if (ofOthers) {
    try {
      admin = await deps.isAdmin(userId)
    } catch (err: unknown) {
      deps.logger.warn(`${what} destinations not checked against their owner`, {
        meta: { ...meta, userId, error: messageOf(err) },
      })
    }
  }
  const kept: string[] = []
  for (const id of chosen) {
    const target = byId.get(id)
    const why =
      target === undefined
        ? read.unreadable.length === 0
          ? 'deleted'
          : null
        : !target.enabled
          ? 'disabled'
          : target.ownerUserId !== undefined && target.ownerUserId !== userId && admin === false
            ? 'not-allowed'
            : null
    if (why === null) {
      kept.push(id)
      continue
    }
    deps.logger.warn(`${what}: a chosen destination is not used`, {
      meta: { ...meta, userId, targetId: id, reason: why },
    })
  }
  const unseen = new Set(kept.filter((id) => !byId.has(id)))
  const unseenWhy =
    unseen.size === 0 ? '' : read.unreadable.map((u) => `${u.addonId}: ${u.error}`).join('; ')
  return { ids: kept, unseen, unseenWhy }
}
