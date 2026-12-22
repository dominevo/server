import { DeviceFeature } from '@dominevo/types'
import type { ReactElement } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useUiText } from '../../../contexts/ui-text'
import { useDeviceProxy, useDeviceStateSlice } from '../../../hooks/use-device-proxy'
import { CoverCard } from '../scenes/cover/CoverCard'
import { coverRoleSpec } from '../scenes/cover/model'
import type { ConnectedCardProps } from './ConnectedPlugCard'
import { sinceText } from './since-text'
import { useAgeTick } from './use-age-tick'
import { useCardCommon } from './use-card-common'
import { reportedCall } from './use-command-notice'
import { useCardStateGate } from './use-card-state-gate'

/**
 * The cover card of a real device, drawn as its role (D1033). It takes a
 * position when the device declares one and binds `setPosition`; the slats
 * when it declares a tilt and binds `setTiltPosition`.
 */
export function ConnectedCoverCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const t = useUiText()
  const client = useTrpcClient()
  const dev = useDeviceProxy(client, deviceId)
  const card = useCardCommon({ deviceId, canActuate })
  const slice = useDeviceStateSlice(dev?.cover === undefined ? undefined : dev.state.cover)
  const cap = dev?.cover
  useAgeTick(slice?.lastChangedAt)
  const gate = useCardStateGate({
    deviceId,
    bound: cap !== undefined,
    known: slice !== undefined,
    canActuate,
  })
  if (gate.shell !== null || cap === undefined) return gate.shell
  const send = reportedCall(card)
  const has = (feature: DeviceFeature): boolean => card.features.includes(feature)
  const setPosition = cap.setPosition
  const setTilt = cap.setTiltPosition
  const stop = cap.stop
  const position = slice?.position ?? null
  const tilt = slice?.tiltPosition ?? null
  return (
    <CoverCard
      orientation={orientation}
      showName={showName}
      model={{
        common: card.common,
        spec: coverRoleSpec(card.role),
        position,
        state: slice?.state ?? null,
        positionable:
          setPosition !== undefined && (has(DeviceFeature.CoverPositionable) || position !== null),
        stoppable: stop !== undefined,
        // No state, no slat position: a stepper needs the value it steps from.
        tilt:
          slice !== undefined && setTilt !== undefined && has(DeviceFeature.CoverTilt)
            ? (tilt ?? 0)
            : null,
        since: slice === undefined ? null : (sinceText(slice.lastChangedAt, Date.now(), t) ?? null),
        unknown: slice === undefined,
      }}
      actions={{
        ...card.actions,
        onOpen: () => send(() => cap.open({})),
        onClose: () => send(() => cap.close({})),
        onStop: () => send(() => stop?.({})),
        onPosition: (next) => send(() => setPosition?.({ position: next })),
        onTilt: (next) => send(() => setTilt?.({ tiltPosition: next })),
      }}
    />
  )
}
