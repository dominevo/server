/** A camera: its still, live by itself only where the widget is set so. The kit never wakes a battery one. */
import type { DeviceTile } from '@dominevo/types'
import { drawnDevice } from '../../dashboards/model/containers'
import { textSetting } from '../../dashboards/model/widget-name'
import type { MapContext } from './context'
import type { Drawn } from './drawn'
import { baseTile } from './plain'
import { nameOf, tileState } from './state'

export function cameraTile(context: MapContext, tile: DeviceTile): Drawn {
  const { widget, size, text } = context
  if (size.w === 1) return baseTile(context, tile)
  return {
    kind: 'camera',
    data: {
      ...tileState(context, tile),
      size,
      deviceId: drawnDevice(tile, tile.authority),
      name: nameOf(context, tile),
      live: textSetting(widget, 'live') === 'auto' ? 'auto' : 'never',
      line:
        tile.state === 'offline'
          ? tile.stateText.text || text('dashboardsApp.tile.offline')
          : text('dashboardsApp.tile.unknown'),
      stateWords: {
        asleep: text('dashboardsApp.tile.asleep'),
        offline: text('dashboardsApp.tile.offline'),
        unavailable: text('dashboardsApp.tile.noPicture'),
      },
    },
  }
}
