import { useFirstPushWait } from '../device-card/connected/CardStateShell'
import { useDeviceCommand } from '../../hooks/use-device-command'
import { useRef } from 'react'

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
 * Sends a command through the shared refusal alert. A command in flight blocks only a REPEAT of
 * itself (same `key`: method and payload): a different command always goes through at once, so
 * Stop, Pause, Cancel and Off are never held back by the command before them. (A lock and an alarm
 * ask before anything is sent, `useGuardedQuestion`.)
 * A late refusal of an older command is dropped when a newer command was sent since, so it
 * never overwrites what the newer one shows.
 */
export function useKeyedCommand(): {
  readonly send: (
    key: string,
    command: () => PromiseLike<unknown> | undefined,
    onError?: (error: unknown) => void,
  ) => void
} {
  const runCommand = useDeviceCommand()
  const flying = useRef(new Set<string>())
  const latest = useRef(0)
  return {
    send: (key, command, onError) => {
      if (flying.current.has(key)) return
      flying.current.add(key)
      const seq = ++latest.current
      runCommand(() => {
        let pending: PromiseLike<unknown> | undefined
        try {
          pending = command()
        } catch (err) {
          flying.current.delete(key)
          throw err
        }
        if (pending === undefined) {
          flying.current.delete(key)
          return undefined
        }
        return Promise.resolve(pending)
          .catch((err: unknown) => {
            if (seq === latest.current) throw err
            return undefined
          })
          .finally(() => flying.current.delete(key))
      }, onError)
    },
  }
}
