import type { DeviceTile } from '@dominevo/types'
import type { ReactNode } from 'react'
import { useSecondReading } from './ReadingLine'
import { TileCard, TileOfDevice } from './TileCard'
import { type SizedWidgetProps, textSetting } from './widget-props'

interface OfTileProps extends SizedWidgetProps {
  readonly tile: DeviceTile
  readonly deviceId: number
  readonly compact: 'name' | 'value' | undefined
}

function OfTile({ widget, size, tile, deviceId, compact }: OfTileProps): ReactNode {
  const reading = useSecondReading(widget, tile, size)
  return (
    <TileCard
      deviceId={deviceId}
      tile={tile}
      title={textSetting(widget, 'title')}
      look={widget.look}
      size={size}
      compact={compact}
      reading={reading}
    />
  )
}

export function DeviceTileWidget({ widget, size }: SizedWidgetProps): ReactNode {
  const title = textSetting(widget, 'title')
  const compact = size.w > 1 ? undefined : textSetting(widget, 'line') === 'name' ? 'name' : 'value'
  return (
    <TileOfDevice deviceId={widget.devices[0]} title={title} compact={compact}>
      {(tile, deviceId) => (
        <OfTile widget={widget} size={size} tile={tile} deviceId={deviceId} compact={compact} />
      )}
    </TileOfDevice>
  )
}
