/** The lights of a room together: each with its state, and how many are on. */
import type { DeviceTile } from '@dominevo/types'
import type { TileRead } from '../../dashboards/data/page-tiles'
import type { RoomRead } from '../../dashboards/data/rooms'
import { lampsOf, lampsSummary } from '../../dashboards/model/lamps'
import { secondaryOf } from '../../dashboards/model/large-form'
import { type RoomDevice, roomDevicesOf } from '../../dashboards/model/room-tiles'
import { drawnStyleOf } from '../../dashboards/model/style-sizes'
import { textSetting } from '../../dashboards/model/widget-name'
import { mainAsk } from '../commands/offered'
import type { LampData } from '../tiles/LightsTile'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { lightsControl } from './lights-control'
import { quietTile } from './plain'
import { lineOf, stateOf, statusOf } from './state'

/** Below this a lit lamp is drawn dim. */
const DIM_UNDER = 50

function litOf(tile: DeviceTile): LampData['lit'] {
  if (statusOf(tile) !== 'ok') return 'unknown'
  if (tile.state !== 'on') return 'off'
  const level = secondaryOf(tile, 'level')?.value
  return level !== undefined && level !== null && level < DIM_UNDER ? 'dim' : 'on'
}

function lampOf(context: MapContext, { deviceId, tile }: RoomDevice): LampData {
  const running = context.running?.includes(deviceId) === true
  return {
    id: String(deviceId),
    fixed: running || statusOf(tile) !== 'ok' || mainAsk(tile) === null,
    name: tile.name,
    icon: tile.state === 'offline' ? 'wifi-off' : tile.icon,
    lit: litOf(tile),
    line: running ? context.text('dashboardsApp.command.running') : lineOf(context, tile),
  }
}

/** The room is not there to draw: it says why. */
function without(context: MapContext, words: string): Drawn {
  const name = textSetting(context.widget, 'title') ?? context.text('dashboardsApp.tile.lights')
  return quietTile(context, { name, line: context.text(words), icon: 'lightbulb' }, 'unknown')
}

const NOT_READ = {
  pending: 'dashboardsApp.tile.loading',
  failed: 'dashboardsApp.tile.unread',
  'needs-update': 'dashboardsApp.tile.needsHub',
  nothing: 'dashboardsApp.tile.noRoom',
} as const

export function lightsTile(
  context: MapContext,
  read: RoomRead,
  tileOf: (deviceId: number) => TileRead,
): Drawn {
  if (read.status !== 'ok') return without(context, NOT_READ[read.status])
  const found = roomDevicesOf(read.room.deviceIds, tileOf)
  if (found.status !== 'ok') return without(context, NOT_READ[found.status])
  const lamps = lampsOf(found.devices)
  if (lamps.length === 0) return without(context, NOT_READ.nothing)
  const styled =
    drawnStyleOf(context.widget) === 'control'
      ? lightsControl(context, read.room.name, lamps)
      : null
  if (styled) return styled
  const { on, silent, total } = lampsSummary(lamps)
  const { text, size } = context
  const summary =
    on > 0
      ? text('dashboardsApp.tile.lightsOn', { count: on })
      : text('dashboardsApp.tile.lightsOff')
  const title =
    textSetting(context.widget, 'title') ??
    text('dashboardsApp.tile.lightsOf', { room: read.room.name })
  const status = silent === total ? 'unknown' : 'ok'
  if (size.w < 2 || size.h < 2) {
    return quietTile(context, { name: title, line: summary, icon: 'lightbulb' })
  }
  return {
    kind: 'lights',
    data: {
      ...stateOf(context, status),
      size: drawingSize(size, 2),
      title,
      summary: silent > 0 ? '' : summary,
      lamps: lamps.map((lamp) => lampOf(context, lamp)),
    },
  }
}
