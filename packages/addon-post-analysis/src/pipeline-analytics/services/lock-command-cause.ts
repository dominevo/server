/**
 * Who opened a lock THROUGH THE HUB, for one opening edge (planning#1683).
 *
 * Asked only when the lock itself says nothing better: it named a user, or a way a person used on
 * the lock (a badge, the thumb-turn), and that is the answer. A command can settle a moment after
 * the bolt moved, so the memory is asked again for a short while; the wait is counted from the
 * edge, and the caller has photographed the cameras meanwhile.
 */
import {
  type DevicePrincipal,
  type IScopedLogger,
  type TransitionActor,
  sensorRaisedOf,
} from '@dominevo/types'
import type { NcLockCommandBy } from '../../notification-center/lock-opener.js'
import { lockPrincipalOf } from '../../notification-center/lock-principal.js'
import type { LockCommandCause } from './lock-command-memory.js'

/** The longest an opening waits, from its edge, for the command that explains it. */
export const LOCK_CAUSE_WAIT_MS = 1_000
/** The longest it then waits for the name. */
export const LOCK_CAUSE_NAME_MS = 1_000
const POLL_MS = 100

export interface LockCauseHost {
  readonly causeOf: () => LockCommandCause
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
}

/** The lock answered the question itself: a user, or a way only somebody at the door can use. */
function lockSays(principal: DevicePrincipal | null | undefined): boolean {
  if (principal === null || principal === undefined) return false
  const { name, userRef, method } = principal
  return name !== null || userRef !== null || (method !== 'remote' && method !== 'unknown')
}

export async function lockCommandCause(
  host: LockCauseHost,
  input: LockCauseInput,
): Promise<NcLockCommandBy | null> {
  if (sensorRaisedOf('lock', input.value) !== true) return null
  if (lockSays(lockPrincipalOf('lock', input.value, input.eventTs))) return null
  let cause = host.causeOf()
  while (cause.verdict === 'none' && host.now() - input.startedAt < LOCK_CAUSE_WAIT_MS) {
    await host.sleep(POLL_MS)
    cause = host.causeOf()
  }
  const tags = { deviceId: input.deviceId }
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
