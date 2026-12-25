import type { ReactNode } from 'react'
import { TileCard, TileOfDevice } from './TileCard'
import { type CoreWidgetProps, textSetting } from './widget-props'

export function DeviceTileWidget({ widget }: CoreWidgetProps): ReactNode {
  const title = textSetting(widget, 'title')
  return (
    <TileOfDevice deviceId={widget.devices[0]} title={title}>
      {(tile, deviceId) => (
        <TileCard deviceId={deviceId} tile={tile} title={title} look={widget.look} />
      )}
    </TileOfDevice>
  )
}
