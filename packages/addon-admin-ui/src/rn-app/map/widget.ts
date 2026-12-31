/** A widget of a page as the tile it is drawn with. */
import type { NowPlayingView } from '@dominevo/types'
import type { TileRead } from '../../dashboards/data/page-tiles'
import type { RoomRead } from '../../dashboards/data/rooms'
import { coreDevicesOf } from '../../dashboards/model/widget-name'
import { cameraTile } from './camera'
import type { DayTrend, MapContext } from './context'
import { deviceTile } from './device'
import type { Drawn } from './drawn'
import { lightsTile } from './lights'
import { missingTile, webTile } from './plain'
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
}

/** The device whose tile the widget is, where it is of one and this app draws it. */
export function drawnDeviceOf({ widget }: Pick<MapContext, 'widget'>): number | undefined {
  if (coreDevicesOf(widget) !== 'one' || !OF_DEVICE.has(widget.widgetId)) return undefined
  return widget.devices[0]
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
  if (widget.widgetId === 'camera') return cameraTile(context, read.tile)
  if (widget.widgetId === 'sensor-chart') return sensorTile(context, read.tile, reads.trend)
  return deviceTile(context, read.tile, reads)
}
