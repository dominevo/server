/** A room: how warm and damp it is, how many of its lights are on, and what its buttons reach. */

import type { TileRead } from '../../dashboards/data/page-tiles'
import type { RoomRead } from '../../dashboards/data/rooms'
import { lampsSummary } from '../../dashboards/model/lamps'
import { type RoomDevice, roomDevicesOf } from '../../dashboards/model/room-tiles'
import { tenths } from '../../dashboards/model/tenths'
import { textSetting } from '../../dashboards/model/widget-name'
import { roomPartsOf } from '../../dashboards/widgets/room/room-parts'
import { sectionFacts } from '../../dashboards/widgets/section-facts'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { localTile } from './local'
import { quietTile } from './plain'
import { stateOf } from './state'

const NOT_READ = {
  pending: 'dashboardsApp.tile.loading',
  failed: 'dashboardsApp.tile.unread',
  'needs-update': 'dashboardsApp.tile.needsHub',
  nothing: 'dashboardsApp.tile.noRoom',
} as const

/** The room is not there to draw: it says why. */
function without(context: MapContext, words: string): Drawn {
  const name = textSetting(context.widget, 'title') ?? context.text('dashboardsApp.tile.room')
  return quietTile(context, { name, line: context.text(words), icon: 'house' }, 'unknown')
}

/** How warm and damp it is, what is open and what nobody knows: only what is known. */
function readingsOf(
  { text, language }: MapContext,
  devices: readonly RoomDevice[],
  unread: number,
): string {
  const write = (value: number): string => tenths(value, language)
  const tiles = devices.map(({ tile }) => localTile(tile, language))
  const facts = sectionFacts(tiles, tiles.length, write).filter(
    ({ kind }) => kind === 'temperature' || kind === 'humidity',
  )
  const { open, silent } = roomPartsOf(devices, write)
  return [
    ...facts.map((fact) => fact.text),
    open > 0 ? text('dashboardsApp.room.open', { count: open }) : null,
    silent > 0 ? text('dashboardsApp.room.silent', { count: silent }) : null,
    unread > 0 ? text('dashboardsApp.room.unread', { count: unread }) : null,
  ]
    .filter((one) => one !== null)
    .join(', ')
}

/** "All off" only where every lamp answered and every device was read. */
function lightsOf(
  { text }: MapContext,
  devices: readonly RoomDevice[],
  unread: number,
): string | null {
  const { lamps } = roomPartsOf(devices, String)
  const { total, on, silent } = lampsSummary(lamps)
  if (on > 0) return text('dashboardsApp.room.lightsOn', { count: on })
  return total > 0 && silent === 0 && unread === 0 ? text('dashboardsApp.room.allOff') : null
}

export function roomTile(
  context: MapContext,
  read: RoomRead,
  tileOf: (deviceId: number) => TileRead,
): Drawn {
  if (read.status !== 'ok') return without(context, NOT_READ[read.status])
  const found = roomDevicesOf(read.room.deviceIds, tileOf)
  if (found.status !== 'ok') return without(context, NOT_READ[found.status])
  const { widget, size, text } = context
  const { devices, unread } = found
  const name = textSetting(widget, 'title') ?? read.room.name
  const { lamps, climates, shades } = roomPartsOf(devices, String)
  const readings = readingsOf(context, devices, unread)
  const lights = lightsOf(context, devices, unread)
  const empty = lamps.length + climates.length + shades.length === 0 && readings === ''
  const lines = [readings, lights ?? '', empty ? text('dashboardsApp.room.noControls') : ''].filter(
    (line) => line !== '',
  )
  if (size.w < 2 || size.h < 2) {
    return quietTile(context, { name, line: lines.join(', '), icon: read.room.icon })
  }
  const { power } = lampsSummary(lamps)
  const { look } = widget
  return {
    kind: 'room',
    data: {
      ...stateOf(context, 'ok'),
      size: drawingSize(size, 2),
      name,
      nameHidden: look?.title === 'hidden',
      // Drawn only where the person chose one: the card has no icon of its own.
      ...((look?.icon !== undefined || look?.accent !== undefined) && {
        icon: look.icon ?? read.room.icon,
      }),
      lines,
      ...(power && {
        lamps: {
          lit: !power.turnsOn,
          label: `${text(`dashboardsApp.room.${power.turnsOn ? 'turnOn' : 'turnOff'}`)}, ${name}`,
          asks: power.asks.map(({ deviceId, ask }) => ({ deviceId, ask })),
        },
      }),
      ...(shades.length > 0 && {
        shades: {
          label: `${text('dashboardsApp.room.blinds')}, ${name}`,
          deviceIds: shades.map(({ deviceId }) => deviceId),
        },
      }),
    },
  }
}
