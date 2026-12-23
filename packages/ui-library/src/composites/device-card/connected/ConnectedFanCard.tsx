import type { FanPreset } from '@dominevo/types'
import type { ReactElement } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useUiText } from '../../../contexts/ui-text'
import {
  useFanPresetsApplyPreset,
  useFanPresetsGetPresets,
  useHeroLayoutGetHeroModel,
} from '../../../generated/system-hooks'
import { useCapabilityPresence } from '../../../hooks/use-capability-presence'
import { useDeviceProxy, useDeviceStateSlice } from '../../../hooks/use-device-proxy'
import { useHeroLiveRefresh } from '../../hero-model/use-hero-live-refresh'
import { FanCard } from '../scenes/fan/FanCard'
import type { ConnectedCardProps } from './ConnectedPlugCard'
import { fanPresetChoice, fanPresetFailure, fanSliceModel } from './fan-model'
import { useCardCommon } from './use-card-common'
import { useMeasurementReadings } from './use-measurement-readings'
import { reportedCall } from './use-command-notice'
import { useSwitchPower } from './use-switch-power'
import { useCardStateGate } from './use-card-state-gate'

const NO_PRESETS: readonly FanPreset[] = []

/**
 * The fan card of a real device: power through `switch` (D1042), the rest
 * through `fan-control` (speed, presets, direction, oscillation and its axes,
 * D1034) and the saved presets of `fan-presets`. A `switch` with the role
 * `switch-fan` is the same card with power alone.
 */
export function ConnectedFanCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const t = useUiText()
  const client = useTrpcClient()
  const dev = useDeviceProxy(client, deviceId)
  const card = useCardCommon({ deviceId, canActuate })
  const power = useSwitchPower({ deviceId, card })
  const fan = useDeviceStateSlice(dev?.fanControl === undefined ? undefined : dev.state.fanControl)
  const presetsPresence = useCapabilityPresence('fan-presets')
  const saved = useFanPresetsGetPresets(
    { deviceId },
    { enabled: presetsPresence === 'present' && dev?.fanControl !== undefined },
  )
  const apply = useFanPresetsApplyPreset()
  // The oscillation controls are the hub's: it computes the chips and steps from the device's limits.
  const hero = useHeroLayoutGetHeroModel(
    { deviceId, canActuate },
    { enabled: dev?.fanControl?.setOscillationAxis !== undefined },
  )
  useHeroLiveRefresh(deviceId, hero.refetch, dev?.fanControl?.setOscillationAxis !== undefined)
  const { readings, open: readingOpen } = useMeasurementReadings(deviceId)
  const gate = useCardStateGate({
    deviceId,
    bound: power.bound,
    known: power.on !== undefined && power.on !== null,
    canActuate,
  })
  if (gate.shell !== null) return gate.shell
  const send = reportedCall(card)
  const cap = dev?.fanControl
  const { oscillationMissing, ...slices } = fanSliceModel({
    fan,
    saved: saved.data ?? NO_PRESETS,
    commands: {
      speed: cap?.setPercentage !== undefined,
      preset: cap?.setPreset !== undefined,
      direction: cap?.setDirection !== undefined,
      oscillating: cap?.setOscillating !== undefined,
      axis: cap?.setOscillationAxis !== undefined,
    },
    features: card.features,
    // A viewer without permission still sees the controls, disabled by the card's gating as the
    // speed and presets are; the hub leaves its model whole.
    ...(hero.data === undefined || hero.data === null
      ? {}
      : { oscillation: hero.data.oscillation }),
    oscillationRead: hero.data === undefined && !hero.isError ? 'loading' : 'settled',
  })
  const common = oscillationMissing
    ? {
        ...card.common,
        notice:
          card.common.notice ??
          t(
            'uiLibrary.deviceCard.fan.oscillationUnavailable',
            'Oscillation controls are unavailable: the hub could not read them',
          ),
      }
    : card.common
  return (
    <FanCard
      orientation={orientation}
      showName={showName}
      {...(readings.length === 0 ? {} : { readingOpen })}
      model={{
        common,
        on: power.on ?? null,
        since: power.since,
        timer: power.timer,
        ...(readings.length === 0 ? {} : { readings }),
        ...slices,
      }}
      actions={{
        ...card.actions,
        onPower: power.onPower,
        onTimerStart: power.onTimerStart,
        onTimerStop: power.onTimerStop,
        onTimerSave: power.onTimerSave,
        onSpeed: (speed) => send(() => cap?.setPercentage?.({ speed })),
        onDirection: (direction) => send(() => cap?.setDirection?.({ direction })),
        onOscillating: (oscillating) => send(() => cap?.setOscillating?.({ oscillating })),
        onAxis: (axis, patch) =>
          send(async () => {
            const result = await cap?.setOscillationAxis?.({ axis, ...patch })
            if (result?.status === 'refused') throw new Error(result.detail)
          }),
        onPreset: (id) => {
          const choice = fanPresetChoice(id)
          if (choice === null) return
          if (choice.kind === 'device') {
            send(() => cap?.setPreset?.({ preset: choice.preset }))
            return
          }
          send(async () => {
            const result = await apply.mutateAsync({
              deviceId,
              presetId: choice.presetId,
            })
            const failure = fanPresetFailure(result)
            if (failure !== null)
              throw new Error(
                t(
                  'uiLibrary.deviceCard.fan.presetIncomplete',
                  'preset not fully applied: {{fields}}',
                  {
                    fields: failure,
                  },
                ),
              )
          })
        },
      }}
    />
  )
}
