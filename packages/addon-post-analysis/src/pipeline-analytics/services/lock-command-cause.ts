/**
 * Who opened a lock THROUGH THE HUB, for one opening edge (planning#1683).
 *
 * Asked only when the lock itself says nothing better: it named a user, or a way a person used on
 * the lock (a badge, the thumb-turn), and that is the answer. A command can settle a moment after
 * the bolt moved, so the memory is asked again for a short while; the wait is counted from the
 * edge, and the caller has photographed the cameras meanwhile.
 *
 * A LOCK TOLD TO LOCK THAT IS NOT FULLY LOCKED (planning#1702) reads `unlocked`, and "opened" is
 * then more than anybody knows: the bolt may not have gone home, or a hand on the thumb-turn may
 * have moved it. The text says only what is true of both, "not fully locked", and never who. It is
 * said when the lock itself reports its bolt so, STILL does {@link LOCK_NOT_HOME_CONFIRM_MS} after
 * the edge (a bolt on its way out says the same for a moment), and the last command carried out
 * before it was to lock. A door that reads open at the edge, or opens in the time after it, is
 * somebody at the door: it is never said then. A door that opened and closed again before the edge
 * does not count. Anything less is the ordinary "not known by whom".
 */
import { type DevicePrincipal, type IScopedLogger, type TransitionActor } from '@dominevo/types'
import type { NcLockCommandBy } from '../../notification-center/lock-opener.js'
import {
  LOCK_DOOR_OPEN_WORD,
  lockRaisedForAlarm,
} from '../../notification-center/lock-door-edge.js'
import { lockPrincipalOf } from '../../notification-center/lock-principal.js'
import type { LockCommandCause } from './lock-command-memory.js'

/** The longest an opening waits, from its edge, for the command that explains it. */
export const LOCK_CAUSE_WAIT_MS = 1_000
/** The longest it then waits for the name. */
export const LOCK_CAUSE_NAME_MS = 1_000
/** How long after the edge the bolt must still be not home; inside the hold of the text (3 s). */
export const LOCK_NOT_HOME_CONFIRM_MS = 2_000
const POLL_MS = 100

export interface LockCauseHost {
  readonly causeOf: () => LockCommandCause
  /** The last thing the hub asked of the lock before the edge was to lock, and it was done. */
  readonly toldToLock: () => boolean
  /** The lock's newest slice still says that its bolt is not home, and no slice since the edge read the door open. */
  readonly stillNotHome: () => boolean
  readonly nameOf: (actor: TransitionActor) => Promise<NcLockCommandBy | null>
  readonly sleep: (ms: number) => Promise<void>
  readonly now: () => number
  readonly logger: IScopedLogger
}

export interface LockCauseInput {
  readonly deviceId: number
  readonly value: Readonly<Record<string, unknown>>
  readonly eventTs: number
  /** When the handler began: the wait is counted from there. */
  readonly startedAt: number
  /** The bolt moved while the lock's word was `door-open`. */
  readonly behindOpenDoor?: boolean
}

/** The lock answered the question itself: a user, or a way only somebody at the door can use. */
function lockSays(principal: DevicePrincipal | null | undefined): boolean {
  if (principal === null || principal === undefined) return false
  const { name, userRef, method } = principal
  return name !== null || userRef !== null || (method !== 'remote' && method !== 'unknown')
}

async function isNotFullyLocked(host: LockCauseHost, input: LockCauseInput): Promise<boolean> {
  if (input.value['notFullyLocked'] !== true || host.causeOf().verdict === 'one') return false
  if (input.behindOpenDoor === true || input.value['state'] === LOCK_DOOR_OPEN_WORD) return false
  const left = LOCK_NOT_HOME_CONFIRM_MS - (host.now() - input.startedAt)
  if (left > 0) await host.sleep(left)
  return host.stillNotHome() && host.toldToLock()
}

export async function lockCommandCause(
  host: LockCauseHost,
  input: LockCauseInput,
): Promise<NcLockCommandBy | null> {
  if (lockRaisedForAlarm(input.value) !== true) return null
  if (lockSays(lockPrincipalOf('lock', input.value, input.eventTs))) return null
  const tags = { deviceId: input.deviceId }
  if (await isNotFullyLocked(host, input)) {
    host.logger.info('lock told to lock reads not fully locked', { tags })
    return { kind: 'not-fully-locked' }
  }
  let cause = host.causeOf()
  while (cause.verdict === 'none' && host.now() - input.startedAt < LOCK_CAUSE_WAIT_MS) {
    await host.sleep(POLL_MS)
    cause = host.causeOf()
  }
  if (cause.verdict !== 'one') {
    host.logger.info('lock opened - no one command explains it', {
      tags,
      meta: { verdict: cause.verdict },
    })
    return null
  }
  const by = await Promise.race([
    host.nameOf(cause.actor),
    host.sleep(LOCK_CAUSE_NAME_MS).then(() => null),
  ])
  host.logger.info('lock opened by a command sent through the hub', {
    tags,
    meta: { actorKind: cause.actor.kind, named: by !== null },
  })
  return by
}
