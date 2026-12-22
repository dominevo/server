import type { ReactElement } from 'react'
import { HeaterCard } from '../scenes/heater/HeaterCard'
import type { ConnectedCardProps } from './ConnectedPlugCard'
import { useCardCommon } from './use-card-common'
import { useSwitchPower } from './use-switch-power'
import { useCardStateGate } from './use-card-state-gate'

/** The heater card of a real `switch` with the role `switch-heater`: power and its timed run. */
export function ConnectedHeaterCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const card = useCardCommon({ deviceId, canActuate })
  const power = useSwitchPower({ deviceId, card })
  const gate = useCardStateGate({
    deviceId,
    bound: power.bound,
    known: power.on !== undefined && power.on !== null,
    canActuate,
  })
  if (gate.shell !== null) return gate.shell
  return (
    <HeaterCard
      orientation={orientation}
      showName={showName}
      model={{
        common: card.common,
        on: power.on ?? null,
        since: power.since,
        timer: power.timer,
      }}
      actions={{
        ...card.actions,
        onPower: power.onPower,
        onTimerStart: power.onTimerStart,
        onTimerStop: power.onTimerStop,
        onTimerSave: power.onTimerSave,
      }}
    />
  )
}
