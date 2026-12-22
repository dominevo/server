import type { ReactElement } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useUiText } from '../../../contexts/ui-text'
import { useDeviceProxy, useDeviceStateSlice } from '../../../hooks/use-device-proxy'
import { useDeviceCommand } from '../../../hooks/use-device-command'
import { HumidifierCard } from '../scenes/humidifier/HumidifierCard'
import { coarseDuration } from './coarse-duration'
import type { ConnectedCardProps } from './ConnectedPlugCard'
import {
  humidifierActivityOf,
  humidifierModeLabel,
  humidifierModeOptions,
} from './humidifier-model'
import { useAgeTick } from './use-age-tick'
import { useCardCommon } from './use-card-common'
import { reportedCommand } from './use-command-notice'
import { useCardStateGate } from './use-card-state-gate'

/**
 * A humidifier or dehumidifier (`humidifier`): power, target humidity within
 * the device's range and mode — each only when the binding implements it.
 */
export function ConnectedHumidifierCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const t = useUiText()
  const client = useTrpcClient()
  const dev = useDeviceProxy(client, deviceId)
  const card = useCardCommon({ deviceId, canActuate })
  const slice = useDeviceStateSlice(
    dev?.humidifier === undefined ? undefined : dev.state.humidifier,
  )
  const display = slice
  const runCommand = useDeviceCommand()
  const cap = dev?.humidifier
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
  const has = (method: string): boolean => card.implements('humidifier', method)
  if (display === undefined) {
    return (
      <HumidifierCard
        orientation={orientation}
        showName={showName}
        model={{
          common: card.common,
          activity: 'unknown',
          since: null,
          currentHumidity: null,
          targetHumidity: null,
          targetSettable: false,
          minHumidity: null,
          maxHumidity: null,
          mode: null,
          modes: [],
          power: null,
          canPowerUnknown: has('setOn'),
        }}
        actions={{
          ...card.actions,
          onPower: (on) => send(() => cap.setOn({ on })),
          onTarget: () => undefined,
          onMode: () => undefined,
        }}
      />
    )
  }
  const activity = humidifierActivityOf(display)
  const since =
    activity === 'off'
      ? coarseDuration(Date.now() - display.lastChangedAt, t)
      : display.mode === null
        ? null
        : humidifierModeLabel(display.mode, t)
  return (
    <HumidifierCard
      orientation={orientation}
      showName={showName}
      model={{
        common: card.common,
        activity,
        since,
        currentHumidity: display.currentHumidity,
        targetHumidity: display.targetHumidity,
        targetSettable: has('setTargetHumidity'),
        minHumidity: display.minHumidity,
        maxHumidity: display.maxHumidity,
        mode: display.mode,
        modes: has('setMode') ? humidifierModeOptions(display.availableModes, t) : [],
        power: has('setOn') ? display.on : null,
      }}
      actions={{
        ...card.actions,
        onPower: (on) => send(() => cap.setOn({ on })),
        onTarget: (humidity) => send(() => cap.setTargetHumidity({ humidity })),
        onMode: (mode) => send(() => cap.setMode({ mode })),
      }}
    />
  )
}
