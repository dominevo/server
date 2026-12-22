import { useFirstPushWait } from '../device-card/connected/CardStateShell'

/**
 * Where a control surface stands on its state (planning#1465):
 * - `known`: the slice pushed a state, draw it.
 * - `loading`: not bound, or the first push is still within its wait; draw nothing.
 * - `unknown`: bound, waited, still no state; draw the commands in both directions,
 *   a state word that says so and nothing computed from an assumed value.
 */
export type ControlStateKind = 'known' | 'loading' | 'unknown'

export function useControlState(
  deviceId: number,
  bound: boolean,
  known: boolean,
): ControlStateKind {
  const waited = useFirstPushWait(deviceId, bound && !known)
  if (known) return 'known'
  return bound && waited ? 'unknown' : 'loading'
}
