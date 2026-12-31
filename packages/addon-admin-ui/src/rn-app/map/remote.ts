/** A player as its remote: the name, the hub's words for its state, and whose keys to draw. */
import type { DeviceTile } from '@dominevo/types'
import { drawnDevice } from '../../dashboards/model/containers'
import type { MapContext } from './context'
import type { Drawn } from './drawn'
import { iconOf, lineOf, nameOf, tileState, toneOfTile } from './state'

export function remoteTile(context: MapContext, tile: DeviceTile): Drawn {
  return {
    kind: 'remote',
    data: {
      ...tileState(context, tile),
      size: context.size,
      name: nameOf(context, tile),
      line: lineOf(context, { ...tile, value: null }),
      icon: iconOf(context, tile),
      tone: toneOfTile(context, tile),
      deviceId: drawnDevice(tile, context.widget.devices[0] ?? tile.authority),
      openWords: context.text('dashboardsApp.sheet.openRemote'),
    },
  }
}
