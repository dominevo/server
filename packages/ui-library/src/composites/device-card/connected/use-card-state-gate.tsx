import type { ReactElement } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useDeviceProxy } from '../../../hooks/use-device-proxy'
import { Skeleton } from '../../../primitives/skeleton'
import { CardStateShell, useFirstPushWait } from './CardStateShell'

export interface CardStateGateInput {
  readonly deviceId: number
  /** The card's capability is among the device's bindings. */
  readonly bound: boolean
  /**
   * The state is known: the slice has pushed and reports a state. False for a
   * slice that is absent AND for one that is present but reports its state as
   * unknown / null.
   */
  readonly known: boolean
  /** False when the viewer may look but not command. */
  readonly canActuate: boolean
}

export interface CardStateGate {
  /** What to return instead of the card (placeholder or "unavailable"); null: draw the card. */
  readonly shell: ReactElement | null
  /**
   * Draw the card with its state shown as unknown and its commands enabled: the
   * capability is bound, the first-push wait is over, and the viewer may actuate.
   */
  readonly unknown: boolean
}

const DRAW: CardStateGate = { shell: null, unknown: false }

/**
 * The one rule for a card whose state is not (yet) known. Not bound: the
 * "unavailable" shell. Known: the card. Unknown while waiting for the first push:
 * the skeleton. Unknown after it, bound and actuating: the card with
 * `unknown: true` — the commands stay, no state is invented. Read-only viewers
 * keep the shell as before.
 */
export function useCardStateGate({
  deviceId,
  bound,
  known,
  canActuate,
}: CardStateGateInput): CardStateGate {
  const client = useTrpcClient()
  const proxy = useDeviceProxy(client, deviceId)
  const waited = useFirstPushWait(deviceId, proxy !== null && bound && !known)
  if (!bound) return { shell: <CardStateShell deviceId={deviceId} bound={false} />, unknown: false }
  if (known) return DRAW
  if (proxy === null) return { shell: <CardStateShell deviceId={deviceId} />, unknown: false }
  if (!waited) {
    return {
      shell: (
        <div className="w-full" data-testid="dc-state-loading" aria-busy="true">
          <Skeleton className="h-72 w-full" />
        </div>
      ),
      unknown: false,
    }
  }
  if (!canActuate) {
    return { shell: <CardStateShell deviceId={deviceId} waited />, unknown: false }
  }
  return { shell: null, unknown: true }
}
