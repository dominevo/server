import type { ReactElement } from 'react'
import { HeaterCard } from '../scenes/heater/HeaterCard'
import type { ConnectedCardProps } from './ConnectedPlugCard'
import { useCardCommon } from './use-card-common'
import { useSwitchPower } from './use-switch-power'
import { CardStateShell } from './CardStateShell'

/** The heater card of a real `switch` with the role `switch-heater`: power and its timed run. */
export function ConnectedHeaterCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const card = useCardCommon({ deviceId, canActuate })
  const power = useSwitchPower({ deviceId, card })
  if (!power.bound) return <CardStateShell deviceId={deviceId} bound={false} />
  if (power.on === undefined) return <CardStateShell deviceId={deviceId} />
  return (
    <HeaterCard
      orientation={orientation}
      showName={showName}
      model={{
        common: card.common,
        on: power.on,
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
