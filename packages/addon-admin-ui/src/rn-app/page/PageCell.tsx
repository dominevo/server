/**
 * One widget of the page. It is drawn again only when what it draws changes: its widget, its size,
 * the tiles of its own devices or how old they are.
 */
import type { DashboardWidget } from '@dominevo/types/client'
import { memo, type ReactElement, useCallback } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import type { TileRead } from '../../dashboards/data/page-tiles'
import type { RoomRead } from '../../dashboards/data/rooms'
import type { GridSize } from '../../dashboards/model/layout'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { textSetting } from '../../dashboards/model/widget-name'
import { handlersFor } from '../commands/handlers'
import type { Outcome } from '../commands/outcome'
import { useAim } from '../commands/use-aim'
import { drawnDeviceOf, mapWidget } from '../map/widget'
import { useOpenCamera } from '../use-open-camera'
import { useWords } from '../words'
import { AgendaCell } from './AgendaCell'
import { ClockCell } from './ClockCell'
import { EventsCell } from './EventsCell'
import { NoteCell } from './NoteCell'
import { TileView } from './TileView'
import { useDayTrend } from './use-day-trend'
import { usePlaying } from './use-playing'
import { WeatherCell } from './WeatherCell'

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
  /** What became of the last command of the widget's device. */
  readonly command: Outcome['status'] | undefined
  /** The devices of this widget with a command on its way, joined by commas. */
  readonly running: string
  readonly onCommand: (deviceId: number, ask: TileAsk) => void
  readonly onOpen: (deviceId: number) => void
  /** The name of the page a tap was set to open; absent where the dashboard has none. */
  readonly tapTitle?: string | undefined
  readonly onPage: (pageId: string) => void
  readonly onShades: (name: string, deviceIds: readonly number[]) => void
  /** Reads the tiles of the page again. */
  readonly onReload: () => void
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

function Cell(props: PageCellProps): ReactElement {
  const { widget, w, h, devices, room, stale, command, running, onCommand, onOpen } = props
  const { tapTitle, onPage, onShades } = props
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
  const openCamera = useOpenCamera()
  const playing = usePlaying(playerTile(size, read))
  const { aimed, step } = useAim(read?.status === 'ok' ? read.tile : undefined, (ask) => {
    if (deviceId !== undefined) onCommand(deviceId, ask)
  })
  const drawn = mapWidget(
    {
      widget,
      size,
      text,
      language,
      stale: stale && read?.status !== 'pending',
      command,
      running: running === '' ? undefined : running.split(',').map(Number),
      aimed,
    },
    { tileOf, room, trend, playing },
  )
  const tap = widget.tap?.kind === 'page' ? widget.tap.pageId : undefined
  const handlers = handlersFor(drawn, {
    page:
      tap === undefined || tapTitle === undefined
        ? undefined
        : {
            label: text('dashboardsApp.room.openPage', { title: tapTitle }),
            open: () => onPage(tap),
          },
    listShades: onShades,
    deviceId,
    tileOf,
    ask: onCommand,
    step,
    open: onOpen,
    openCamera,
    openLabel: text('dashboardsApp.sheet.open'),
  })
  return <TileView drawn={drawn} handlers={handlers} />
}

const sameRead = (a: TileRead, b: TileRead): boolean =>
  a.status === 'ok' ? b.status === 'ok' && a.tile === b.tile : a.status === b.status

const sameRoom = (a: RoomRead, b: RoomRead): boolean =>
  a.status === 'ok'
    ? b.status === 'ok' && a.room.name === b.room.name && a.room.icon === b.room.icon
    : a.status === b.status

const same = (a: PageCellProps, b: PageCellProps): boolean =>
  a.widget === b.widget &&
  a.w === b.w &&
  a.h === b.h &&
  a.stale === b.stale &&
  a.command === b.command &&
  a.running === b.running &&
  a.onCommand === b.onCommand &&
  a.onOpen === b.onOpen &&
  a.tapTitle === b.tapTitle &&
  a.onPage === b.onPage &&
  a.onShades === b.onShades &&
  a.onReload === b.onReload &&
  sameRoom(a.room, b.room) &&
  a.devices.length === b.devices.length &&
  a.devices.every((one, i) => {
    const other = b.devices[i]
    return other?.deviceId === one.deviceId && sameRead(one.read, other.read)
  })

/** The widgets that have something of their own beside the tiles. */
const OWN: Readonly<Record<string, (props: PageCellProps) => ReactElement>> = {
  agenda: AgendaCell,
  'camera-events': EventsCell,
  clock: ClockCell,
  note: NoteCell,
  weather: WeatherCell,
}

function AnyCell(props: PageCellProps): ReactElement {
  const { source, widgetId } = props.widget
  const Own = source === 'core' ? OWN[widgetId] : undefined
  return Own ? <Own {...props} /> : <Cell {...props} />
}

export const PageCell = memo(AnyCell, same)
