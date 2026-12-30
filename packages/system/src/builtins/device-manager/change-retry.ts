/**
 * The spaced tries of a change of form (planning#1462): when an owner that refused, or could not
 * answer, is asked again. How many were spent and when the next is due is on the device row, so a
 * restart neither forgets them nor starts them over.
 */
import type { DeviceFormReason } from '@dominevo/types'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/**
 * The first ones cover an owner restarting, the sum (about a day) a bridge somebody has to bring
 * back. When they are spent, what was asked for stays where it is.
 */
export const BACK_RETRY_DELAYS_MS: readonly number[] = [
  MINUTE / 2,
  MINUTE,
  5 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
  4 * HOUR,
  8 * HOUR,
  8 * HOUR,
]

/**
 * Why a step is run. `register`: a device registered while a spaced try is set; that happens many
 * times a second while an integration starts, so it asks nobody. `now`: something that says the
 * answer may have changed (an owner became ready, the hub started, the operator asked), or a pass
 * that could not judge and is run again; it does not use up a spaced try. `due`: a spaced try,
 * which does.
 */
export type BackAttempt = 'register' | 'now' | 'due'

export interface SpacedTries {
  /** How many of {@link BACK_RETRY_DELAYS_MS} were spent. */
  readonly tries: number
  /** Epoch ms of the next one; absent until something refused. */
  readonly retryAt?: number | undefined
  /** What the last try was refused for. */
  readonly waitingFor?: readonly DeviceFormReason[] | undefined
}

/** The tries after `attempt` was refused for `waitingFor`; `null` when they are spent. */
export function nextTry(
  now: number,
  before: SpacedTries,
  attempt: BackAttempt,
  waitingFor: readonly DeviceFormReason[],
): (SpacedTries & { readonly retryAt: number }) | null {
  // A try out of turn leaves the next one where it was: many of them must not put it off for ever.
  if (attempt !== 'due' && before.retryAt !== undefined && before.retryAt > now) {
    return { tries: before.tries, retryAt: before.retryAt, waitingFor }
  }
  const tries = before.tries + (attempt === 'due' ? 1 : 0)
  const delay = BACK_RETRY_DELAYS_MS[tries]
  return delay === undefined ? null : { tries, retryAt: now + delay, waitingFor }
}
