import { AlertTriangle } from 'lucide-react'
import { type ReactElement, useEffect, useState } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useUiText } from '../../../contexts/ui-text'
import { useDeviceProxy } from '../../../hooks/use-device-proxy'
import { Skeleton } from '../../../primitives/skeleton'
import { EmptyState } from '../../empty-state'

/** How long a bound card waits for its first state push before it says there is none. */
export const CARD_FIRST_PUSH_MS = 6_000

export interface CardStateShellProps {
  readonly deviceId: number
  /**
   * False when the device's bindings answered and the card's capability is not
   * among them (or a read failed): the answer is "absent", not "not yet known".
   * Absent: the card was bound and is only waiting for its first state.
   */
  readonly bound?: boolean
  /** The first-push wait already ran in the caller (`useCardStateGate`): do not start a second one. */
  readonly waited?: boolean
}

/**
 * The per-device first-push wait: true once `waiting` has held for
 * `CARD_FIRST_PUSH_MS` on this device. One mechanism for the shell and for the
 * cards that draw themselves with an unknown state after it (`useCardStateGate`).
 */
export function useFirstPushWait(deviceId: number, waiting: boolean): boolean {
  const [waitedFor, setWaitedFor] = useState<number | null>(null)
  useEffect(() => {
    if (!waiting) return undefined
    const timer = setTimeout(() => setWaitedFor(deviceId), CARD_FIRST_PUSH_MS)
    return () => clearTimeout(timer)
  }, [waiting, deviceId])
  return waitedFor === deviceId
}

/**
 * What a connected card draws while it has nothing to draw: the hero frame is
 * never an empty hole. Not yet known (the bindings are loading, or a bound slice
 * has not pushed its first value) is a placeholder; an answer of nothing is an
 * "unavailable" card with a short reason, so a missing state never reads as a
 * missing device.
 */
export function CardStateShell({
  deviceId,
  bound,
  waited: waitedAlready = false,
}: CardStateShellProps): ReactElement {
  const t = useUiText()
  const client = useTrpcClient()
  const proxy = useDeviceProxy(client, deviceId)
  // Waiting: the bindings have not answered (a failed read never does), or a
  // bound slice has not pushed its first value. The wait is per device.
  const waiting = proxy === null || bound !== false
  const waitedHere = useFirstPushWait(deviceId, waiting && !waitedAlready)
  const waited = waitedAlready || waitedHere
  if (waiting && !waited) {
    return (
      <div className="w-full" data-testid="dc-state-loading" aria-busy="true">
        <Skeleton className="h-72 w-full" />
      </div>
    )
  }
  return (
    <div
      className="w-full rounded-xl border border-border bg-surface"
      data-testid="dc-state-unavailable"
    >
      <EmptyState
        icon={AlertTriangle}
        title={t('uiLibrary.deviceCard.unavailable.title', 'This device card is unavailable')}
        description={
          proxy === null
            ? t('uiLibrary.deviceCard.unavailable.unread', 'The device could not be read.')
            : bound === false
              ? t(
                  'uiLibrary.deviceCard.unavailable.unbound',
                  'The device does not report the state this card shows.',
                )
              : t(
                  'uiLibrary.deviceCard.unavailable.noState',
                  'The device has not reported its state yet.',
                )
        }
      />
    </div>
  )
}
