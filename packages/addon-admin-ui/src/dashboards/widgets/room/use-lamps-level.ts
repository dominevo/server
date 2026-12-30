/** One brightness for all the lights of a room, and what is shown while they answer. */
import { useTranslation } from 'react-i18next'
import { brightnessAsks, type LampsSummary } from '../../model/lamps'
import type { RoomDevice } from '../../model/room-tiles'
import type { GroupCommands } from './use-group-commands'
import { useHeldLevel } from './use-held-level'

export interface LampsLevel {
  readonly label: string
  readonly value: number | null
  /** `false` when not one of them took it. */
  readonly ask: (value: number) => Promise<boolean>
}

export function useLampsLevel(
  lamps: readonly RoomDevice[],
  brightness: LampsSummary['brightness'],
  commands: GroupCommands,
): LampsLevel {
  const { t } = useTranslation()
  const level = useHeldLevel(brightness?.value ?? null)
  const label = t('dashboards.room.brightness')
  const ask = async (value: number): Promise<boolean> => {
    const asks = brightnessAsks(lamps, value, label)
    if (asks.length === 0) return false
    const failed = commands.askEach(asks)
    level.hold(
      value,
      failed.then((count) => (count === 0 ? 'all' : 'some')),
    )
    return (await failed) < asks.length
  }
  return { label, value: level.value, ask }
}
