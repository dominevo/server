/** The icon of a tile in its tone: a question mark when nobody knows its state. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { CircleHelp } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  IconTile,
  type IconTileProps,
  TONE_FILL,
  toneClass,
  UNKNOWN_ICON,
  useIcon,
} from './TileFrame'

/** Not on, and nothing wrong: the only time the icon has the colour chosen for it. */
const isResting = ({ tone }: DeviceTile, lit: boolean): boolean =>
  !lit && tone !== 'danger' && tone !== 'warning'

export const isLit = (tile: DeviceTile): boolean => tile.lit === true && tile.tone !== 'muted'

export interface TileIconProps {
  readonly tile: DeviceTile
  readonly look?: DashboardWidgetLook | undefined
  readonly unknown: boolean
  readonly size?: IconTileProps['size']
}

export function TileIcon({ tile, look, unknown, size = 'small' }: TileIconProps): ReactNode {
  const icon = useIcon(look?.icon, tile.icon)
  // The icon of a lock or a door shows a state, so an unknown one is not drawn.
  if (unknown) return <IconTile icon={CircleHelp} className={UNKNOWN_ICON} size={size} />
  const lit = isLit(tile)
  const accent = isResting(tile, lit) ? look?.accent : undefined
  return (
    <IconTile
      icon={icon}
      className={accent ? TONE_FILL[accent] : toneClass(tile.tone, lit)}
      size={size}
    />
  )
}
