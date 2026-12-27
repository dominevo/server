import type { ReactNode } from 'react'
import { TileCard, TileOfDevice } from './TileCard'
import { type SizedWidgetProps, textSetting } from './widget-props'

export function DeviceTileWidget({ widget, size }: SizedWidgetProps): ReactNode {
  const title = textSetting(widget, 'title')
  const compact = size.w > 1 ? undefined : textSetting(widget, 'line') === 'name' ? 'name' : 'value'
  return (
    <TileOfDevice deviceId={widget.devices[0]} title={title} compact={compact}>
      {(tile, deviceId) => (
        <TileCard
          deviceId={deviceId}
          tile={tile}
          title={title}
          look={widget.look}
          size={size}
          compact={compact}
        />
      )}
    </TileOfDevice>
  )
}
