import { DeviceFeature } from '@dominevo/types'
import type { ReactElement } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useUiText } from '../../../contexts/ui-text'
import { useDeviceProxy, useDeviceStateSlice } from '../../../hooks/use-device-proxy'
import { useDeviceCommand } from '../../../hooks/use-device-command'
import { ValveCard } from '../scenes/valve/ValveCard'
import { coarseDuration } from './coarse-duration'
import type { ConnectedCardProps } from './ConnectedPlugCard'
import { useAgeTick } from './use-age-tick'
import { useCardCommon } from './use-card-common'
import { reportedCommand } from './use-command-notice'
import { useCardStateGate } from './use-card-state-gate'

/**
 * A valve (`valve`): open, close, stop and — when the device declares
 * `valve-positionable` — a position. Home Assistant's valve always implements
 * `setPosition`; the feature is what makes the slider real.
 */
export function ConnectedValveCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const t = useUiText()
  const client = useTrpcClient()
  const dev = useDeviceProxy(client, deviceId)
  const card = useCardCommon({ deviceId, canActuate })
  const slice = useDeviceStateSlice(dev?.valve === undefined ? undefined : dev.state.valve)
  const display = slice
  const runCommand = useDeviceCommand()
  const cap = dev?.valve
  useAgeTick(display?.lastChangedAt)
  const gate = useCardStateGate({
    deviceId,
    bound: cap !== undefined,
    known: display !== undefined,
    canActuate,
  })
  if (gate.shell !== null || cap === undefined) return gate.shell
  const send = reportedCommand(runCommand, {
    fail: card.fail,
    succeed: card.succeed,
  })
  const has = (method: string): boolean => card.implements('valve', method)
  return (
    <ValveCard
      orientation={orientation}
      showName={showName}
      model={{
        common: card.common,
        activity: display?.state ?? 'unknown',
        since:
          display !== undefined && display.lastChangedAt > 0
            ? coarseDuration(Date.now() - display.lastChangedAt, t)
            : null,
        position: display?.position ?? null,
        positionable: card.features.includes(DeviceFeature.ValvePositionable),
        canOpen: has('open'),
        canClose: has('close'),
        canStop: has('stop'),
      }}
      actions={{
        ...card.actions,
        onOpen: () => send(() => cap.open({})),
        onClose: () => send(() => cap.close({})),
        onStop: () => send(() => cap.stop({})),
        onPosition: (position) => {
          const set = cap.setPosition
          if (set !== undefined) send(() => set({ position }))
        },
      }}
    />
  )
}
