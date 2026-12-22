import { useFirstPushWait } from '../device-card/connected/CardStateShell'
import { useDeviceCommand } from '../../hooks/use-device-command'
import { useOneShotCommand } from '../../hooks/use-one-shot-command'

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

/**
 * A switch slice whose `on` is null (`SwitchStatus.on` is `boolean | null`) is as unknown as
 * no slice at all: never drawn as Off, never offered as a toggle (planning#1465).
 */
export function switchOnKnown(slice: { readonly on: boolean | null } | undefined): boolean {
  return slice !== undefined && slice.on !== null
}

/** Busy for an unknown view: the slice's own availability when one is present, else reachability. */
export function unknownBusy(slice: unknown, available: boolean, online: boolean): boolean {
  return !(slice === undefined ? online : available)
}

/**
 * One command at a time through the shared refusal alert: a second tap while the first is in
 * flight sends nothing (`send` is then a no-op), and a refusal is shown as the readable alert.
 */
export function useSingleFlightCommand(): {
  readonly inFlight: boolean
  readonly send: (command: () => PromiseLike<unknown> | undefined) => void
} {
  const runCommand = useDeviceCommand()
  const shot = useOneShotCommand()
  return {
    inFlight: shot.inFlight,
    send: (command) => {
      const claimed = shot.claim(command)
      if (claimed !== null) runCommand(claimed)
    },
  }
}
