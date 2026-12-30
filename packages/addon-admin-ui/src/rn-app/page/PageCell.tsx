/**
 * One widget of the page. It is drawn again only when what it draws changes: its widget, its size,
 * the tiles of its own devices or how old they are.
 */
import type { DashboardWidget } from '@dominevo/types/client'
import { memo, type ReactElement, useCallback } from 'react'
import { useWindowDimensions } from 'react-native'
import { useDashboardHost } from '../../dashboards/data/host'
import type { TileRead } from '../../dashboards/data/page-tiles'
import type { RoomRead } from '../../dashboards/data/rooms'
import type { GridSize } from '../../dashboards/model/layout'
import { textSetting } from '../../dashboards/model/widget-name'
import { drawnDeviceOf, mapWidget } from '../map/widget'
import { useWords } from '../words'
import { TileView } from './TileView'
import { useDayTrend } from './use-day-trend'
import { usePlaying } from './use-playing'

export interface CellDevice {
  readonly deviceId: number
  readonly read: TileRead
}

export interface PageCellProps {
  readonly widget: DashboardWidget
  readonly w: number
  readonly h: number
  /** The widget's device, or the devices of its room. */
  readonly devices: readonly CellDevice[]
  readonly room: RoomRead
  readonly stale: boolean
}

/** A line is drawn only where the tile is tall enough for it, and only for a reading. */
function trendTile(widget: DashboardWidget, size: GridSize, read: TileRead | undefined) {
  if (size.w < 2 || size.h < 2 || read?.status !== 'ok') return undefined
  const charted = widget.widgetId === 'sensor-chart' || read.tile.kind === 'sensor-measurement'
  const known = read.tile.state !== 'offline' && read.tile.state !== 'unknown'
  return charted && known ? read.tile : undefined
}

/** Where a player that is on has room to say what it plays. */
function playerTile(size: GridSize, read: TileRead | undefined) {
  if (size.w < 2 || read?.status !== 'ok' || read.tile.kind !== 'media') return undefined
  const { state } = read.tile
  return state === 'off' || state === 'offline' || state === 'unknown' ? undefined : read.tile
}

function Cell({ widget, w, h, devices, room, stale }: PageCellProps): ReactElement {
  const text = useWords()
  const { language } = useDashboardHost()
  const size = { w, h }
  const deviceId = drawnDeviceOf({ widget })
  const tileOf = useCallback(
    (id: number): TileRead =>
      devices.find((one) => one.deviceId === id)?.read ?? { status: 'pending' },
    [devices],
  )
  const read = deviceId === undefined ? undefined : tileOf(deviceId)
  const trend = useDayTrend({
    tile: trendTile(widget, size, read),
    deviceId,
    seriesKey: textSetting(widget, 'series'),
  })
  const playing = usePlaying(playerTile(size, read))
  const drawn = mapWidget(
    { widget, size, text, language, stale: stale && read?.status !== 'pending' },
    { tileOf, room, trend, playing },
  )
  return <TileView drawn={drawn} />
}

const sameRead = (a: TileRead, b: TileRead): boolean =>
  a.status === 'ok' ? b.status === 'ok' && a.tile === b.tile : a.status === b.status

const sameRoom = (a: RoomRead, b: RoomRead): boolean =>
  a.status === 'ok' ? b.status === 'ok' && a.room.name === b.room.name : a.status === b.status

const same = (a: PageCellProps, b: PageCellProps): boolean =>
  a.widget === b.widget &&
  a.w === b.w &&
  a.h === b.h &&
  a.stale === b.stale &&
  sameRoom(a.room, b.room) &&
  a.devices.length === b.devices.length &&
  a.devices.every((one, i) => {
    const other = b.devices[i]
    return other?.deviceId === one.deviceId && sameRead(one.read, other.read)
  })

export const PageCell = memo(Cell, same)
