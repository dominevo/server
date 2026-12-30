/** One press for every light of a room; it has the colour of the light while one is on. */
import { Lightbulb, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { LampsSummary } from '../../model/lamps'
import type { RoomDevice } from '../../model/room-tiles'
import { litFill, Pad, type PadProps } from '../large/Pad'
import type { GroupCommands } from './use-group-commands'

/** The colour of the lights that are on; a light always has one. */
export const lampsFill = (lamps: readonly RoomDevice[]): string | undefined =>
  lamps.map(({ tile }) => litFill(tile)).find((fill) => fill !== undefined)

export interface PowerPadProps {
  readonly lamps: readonly RoomDevice[]
  readonly summary: LampsSummary
  readonly commands: GroupCommands
  readonly icon?: LucideIcon
  readonly words?: PadProps['words']
  readonly className?: string
}

export function PowerPad(props: PowerPadProps): ReactNode {
  const { lamps, summary, commands, icon = Lightbulb, words, className } = props
  const { t } = useTranslation()
  const { power } = summary
  if (!power) return null
  return (
    <Pad
      icon={icon}
      label={t(power.turnsOn ? 'dashboards.room.allOn' : 'dashboards.room.allOff')}
      words={words}
      fill={power.turnsOn ? undefined : lampsFill(lamps)}
      disabled={commands.blocked}
      onPress={() => void commands.askAll(power.asks)}
      {...(className !== undefined && { className })}
    />
  )
}
