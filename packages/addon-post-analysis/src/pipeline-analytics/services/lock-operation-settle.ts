/**
 * THE LOCK RACE (planning#1234): a lock's state edge and the operation that explains it reach
 * the hub as two patches. A rule evaluated on the edge would read the PREVIOUS operation - the
 * last user - and either fire "only Alice" for Bob or miss Alice. So for `lock-control` only,
 * when the slice's `lastOperation` does not explain the edge, the slice is re-read until it does,
 * bounded by {@link LOCK_SETTLE_BOUND_MS}.
 *
 * It never blocks forever and never guesses: past the bound the original slice goes on, which
 * names nobody (`lockPrincipalOf` reads a stale operation as null), and one line says so. A slice
 * with no `lastOperation` at all is not waited on: that provider cannot tell, and a wait could
 * only delay it. The re-read is a read, never a write; a failed one is a lost attempt (D393).
 */
import type { IScopedLogger } from '@dominevo/types'
import { readLockOperation } from '../../notification-center/lock-principal.js'

export const LOCK_SETTLE_BOUND_MS = 2_000
export const LOCK_SETTLE_POLL_MS = 100

const LOCK_CAP = 'lock-control'

export interface LockSettlePorts {
  /** The device's runtime slices by cap name; `null` = the read failed. */
  readonly readSlices: (deviceId: number) => Promise<Readonly<Record<string, unknown>> | null>
  readonly sleep: (ms: number) => Promise<void>
  readonly now: () => number
  readonly logger: IScopedLogger
}

export interface LockSettleInput {
  readonly deviceId: number
  readonly capName: string
  readonly slice: Readonly<Record<string, unknown>>
  /** When the edge happened (the event's timestamp). */
  readonly eventTs: number
}

function lastOperationOf(slice: unknown): unknown {
  if (typeof slice !== 'object' || slice === null) return undefined
  return Object.entries(slice).find(([key]) => key === 'lastOperation')?.[1]
}

/**
 * The slice the event should carry: the original, or the original with the `lastOperation` that
 * caught up. The state is never taken from the re-read - a later edge is its own event.
 */
export async function settleLockOperation(
  ports: LockSettlePorts,
  input: LockSettleInput,
): Promise<Readonly<Record<string, unknown>>> {
  const { deviceId, capName, slice, eventTs } = input
  if (capName !== LOCK_CAP) return slice
  if (readLockOperation(slice, eventTs).freshness !== 'stale') return slice
  const startedAt = ports.now()
  let reads = 0
  while (ports.now() - startedAt < LOCK_SETTLE_BOUND_MS) {
    await ports.sleep(LOCK_SETTLE_POLL_MS)
    reads += 1
    const fresh = (await ports.readSlices(deviceId))?.[LOCK_CAP]
    const operation = lastOperationOf(fresh)
    if (operation === undefined) continue
    const candidate = { ...slice, lastOperation: operation }
    if (readLockOperation(candidate, eventTs).freshness === 'current') {
      ports.logger.debug('lock operation arrived after the state edge - read before the rules', {
        tags: { deviceId },
        meta: { waitedMs: ports.now() - startedAt, reads },
      })
      return candidate
    }
  }
  ports.logger.info('lock operation did not catch up with the state edge - no user named', {
    tags: { deviceId },
    meta: { boundMs: LOCK_SETTLE_BOUND_MS, reads },
  })
  return slice
}
