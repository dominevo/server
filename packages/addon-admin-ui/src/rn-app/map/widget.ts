/** A widget of a page as the tile it is drawn with. */
import type { DeviceTile, NowPlayingView } from '@dominevo/types'
import { secondDeviceOf } from '@dominevo/types/client'
import type { TileRead } from '../../dashboards/data/page-tiles'
import type { RoomRead } from '../../dashboards/data/rooms'
import { coreDevicesOf } from '../../dashboards/model/widget-name'
import { cameraTile } from './camera'
import type { DayTrend, MapContext } from './context'
import { deviceTile } from './device'
import type { Drawn } from './drawn'
import { lightsTile } from './lights'
import { missingTile, webTile } from './plain'
import { withReading } from './reading'
import { roomTile } from './room'
import { sensorTile } from './sensor'

/** The kinds of core widget drawn here that are of one device. */
const OF_DEVICE = new Set(['device-tile', 'camera', 'sensor-chart', 'scene-button', 'media-player'])

export interface WidgetReads {
  /** The tile of the widget's device, or of each device of its room. */
  readonly tileOf: (deviceId: number) => TileRead
  /** The room of a widget about one. */
  readonly room: RoomRead
  readonly trend: DayTrend | null
  /** What the widget's player plays. */
  readonly playing?: NowPlayingView | null
  /** The keys of the remote of the widget's player. */
  readonly roles?: ReadonlySet<string> | null
}

/** The device whose tile the widget is, where it is of one and this app draws it. */
export function drawnDeviceOf({ widget }: Pick<MapContext, 'widget'>): number | undefined {
  if (coreDevicesOf(widget) !== 'one' || !OF_DEVICE.has(widget.widgetId)) return undefined
  return widget.devices[0]
}

/** The widgets that are told the tiles of their devices and read the rest themselves. */
const READS_ITS_OWN = new Set(['camera-events'])

/** The devices a widget is told the tiles of, its room's aside. */
export function toldDevicesOf(widget: MapContext['widget']): readonly number[] {
  if (widget.source === 'core' && READS_ITS_OWN.has(widget.widgetId)) return widget.devices
  const one = drawnDeviceOf({ widget })
  if (one === undefined) return []
  const second = secondDeviceOf(widget)
  return second === undefined ? [one] : [one, second]
}

/** A door or a window left open asks to be seen, as a lock left unlocked does. */
export function alerted(tile: DeviceTile): DeviceTile {
  const open = tile.role === 'contact' && tile.state === 'open' && tile.tone !== 'danger'
  return open ? { ...tile, tone: 'warning' } : tile
}

export function mapWidget(context: MapContext, reads: WidgetReads): Drawn {
  const { widget } = context
  if (widget.source === 'core' && widget.widgetId === 'room-lights') {
    return lightsTile(context, reads.room, reads.tileOf)
  }
  if (widget.source === 'core' && widget.widgetId === 'room') {
    return roomTile(context, reads.room, reads.tileOf)
  }
  if (widget.source !== 'core' || !OF_DEVICE.has(widget.widgetId)) return webTile(context)
  const deviceId = drawnDeviceOf(context)
  if (deviceId === undefined) return missingTile(context, 'gone')
  const read = reads.tileOf(deviceId)
  if (read.status !== 'ok') return missingTile(context, read.status)
  const tile = alerted(read.tile)
  if (widget.widgetId === 'camera') return cameraTile(context, tile)
  if (widget.widgetId === 'sensor-chart') return sensorTile(context, tile, reads.trend)
  const drawn = deviceTile(context, tile, reads)
  return widget.widgetId === 'device-tile' ? withReading(drawn, context, tile, reads.tileOf) : drawn
}
