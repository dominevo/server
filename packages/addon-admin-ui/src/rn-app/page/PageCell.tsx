/**
 * One widget of the page. It is drawn again only when what it draws changes: its widget, its size,
 * the tiles of its own devices or how old they are.
 */
import type { DashboardWidget } from '@dominevo/types/client'
import { useKitFrameActive } from '@dominevo/viewer-kit'
import { memo, type ReactElement, useCallback } from 'react'
import { useDashboardHost, useHubConnected } from '../../dashboards/data/host'
import type { TileRead } from '../../dashboards/data/page-tiles'
import type { RoomRead } from '../../dashboards/data/rooms'
import { drawnDevice } from '../../dashboards/model/containers'
import type { GridSize } from '../../dashboards/model/layout'
import { quickFormOf } from '../../dashboards/model/quick-keys'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { drawnStyleOf } from '../../dashboards/model/style-sizes'
import { textSetting } from '../../dashboards/model/widget-name'
import { handlersFor } from '../commands/handlers'
import type { Outcome } from '../commands/outcome'
import type { Sent } from '../commands/send'
import { useAim } from '../commands/use-aim'
import type { Commander, KeyPressed } from '../commands/use-commander'
import { useRemoteKeys } from '../commands/use-remote-keys'
import type { Drawn } from '../map/drawn'
import { isQuick } from '../map/quick'
import { drawnDeviceOf, mapWidget } from '../map/widget'
import { useCovered } from '../tiles/covered'
import { CellRowsContext } from '../tiles/grid'
import { useOpenCamera } from '../use-open-camera'
import { useWords } from '../words'
import { AgendaCell } from './AgendaCell'
import { AttentionCell } from './AttentionCell'
import { AutoListCell } from './AutoListCell'
import { BatteryCell } from './BatteryCell'
import { ClockCell } from './ClockCell'
import { ComputedValueCell } from './ComputedValueCell'
import { DeviceCardCell } from './DeviceCardCell'
import { EnergyCell } from './EnergyCell'
import { EventsCell } from './EventsCell'
import { NoteCell } from './NoteCell'
import { PeopleCell } from './PeopleCell'
import { SystemCell } from './SystemCell'
import { TileView } from './TileView'
import { useDayTrend } from './use-day-trend'
import { usePlaying } from './use-playing'
import { useRemoteRoles } from './use-remote-roles'
import { WeatherCell } from './WeatherCell'

export interface CellDevice {
  readonly deviceId: number
  readonly read: TileRead
  /** What became of the last command sent to it. */
  readonly command?: Outcome['status'] | undefined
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
  readonly onCommand: Commander['ask']
  readonly onOpen: (deviceId: number) => void
  /** The name of the page a tap was set to open; absent where the dashboard has none. */
  readonly tapTitle?: string | undefined
  readonly onPage: (pageId: string) => void
  readonly onShades: (name: string, deviceIds: readonly number[]) => void
  /** Several devices of the widget under a title of their own: one is chosen. */
  readonly onList: (title: string, deviceIds: readonly number[]) => void
  /** Reads the tiles of the page again. */
  readonly onReload: () => void
  /** What became of a key of the remote of the widget's player. */
  readonly onKey: (deviceId: number, key: KeyPressed, sent: Sent) => void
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

/** The player whose keys a remote-style tile with room for some of them reads. */
function quickPlayer(widget: DashboardWidget, size: GridSize, read: TileRead | undefined) {
  if (quickFormOf(size) === 'none' || read?.status !== 'ok') return undefined
  return isQuick({ widget }, read.tile) ? drawnDevice(read.tile, read.tile.authority) : undefined
}

/**
 * The keys of a remote-style tile: what they send, and whether they may. Nothing leaves from values
 * that are old or from under a sheet or a question, and only the power of a player that is away or
 * in a state nobody knows.
 */
function useTileKeys(drawn: Drawn, deviceId: number | undefined, { onKey }: PageCellProps) {
  const covered = useCovered()
  const connected = useHubConnected()
  const looking = useKitFrameActive()
  const data = drawn.kind === 'quick' ? drawn.data : null
  const resting = data?.rests ?? { inert: true }
  const inert = resting.inert || covered || !connected || !looking
  const { only } = resting
  // A power nobody knows the end of is not pressed again, as on any tile.
  const unsure = data?.status === 'unsure' || data?.status === 'running'
  const withheld = unsure ? data?.keys.power : undefined
  const keys = useRemoteKeys(data?.deviceId ?? 0, { inert, only, withheld }, (role, sent) => {
    if (!data || deviceId === undefined) return
    const { name, icon, words } = data
    onKey(deviceId, { name, icon, label: words[role] ?? role, role }, sent)
  })
  return { ...keys, inert, only }
}

function Cell(props: PageCellProps): ReactElement {
  const { widget, w, h, devices, room, stale, command, running, onCommand, onOpen } = props
  const { tapTitle, onPage, onShades, onList } = props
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
  const roles = useRemoteRoles(quickPlayer(widget, size, read))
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
    { tileOf, room, trend, playing, roles },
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
    listDevices: onList,
    listLabel: text('dashboardsApp.lights.oneByOne'),
    deviceId,
    tileOf,
    ask: onCommand,
    step,
    open: onOpen,
    openCamera,
    openLabel: text('dashboardsApp.sheet.open'),
  })
  const keys = useTileKeys(drawn, deviceId, props)
  return <TileView drawn={drawn} handlers={handlers} keys={keys} />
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
  a.onList === b.onList &&
  a.onReload === b.onReload &&
  a.onKey === b.onKey &&
  sameRoom(a.room, b.room) &&
  a.devices.length === b.devices.length &&
  a.devices.every((one, i) => {
    const other = b.devices[i]
    return (
      other?.deviceId === one.deviceId &&
      other.command === one.command &&
      sameRead(one.read, other.read)
    )
  })

/** The widgets that have something of their own beside the tiles. */
const OWN: Readonly<Record<string, (props: PageCellProps) => ReactElement>> = {
  agenda: AgendaCell,
  attention: AttentionCell,
  'auto-list': AutoListCell,
  battery: BatteryCell,
  'camera-events': EventsCell,
  clock: ClockCell,
  'computed-value': ComputedValueCell,
  'device-card': DeviceCardCell,
  energy: EnergyCell,
  note: NoteCell,
  people: PeopleCell,
  system: SystemCell,
  weather: WeatherCell,
}

function AnyCell(props: PageCellProps): ReactElement {
  const { source, widgetId } = props.widget
  // "Complete" is the whole card of the device, whichever widget was given that style.
  const Own =
    source !== 'core'
      ? undefined
      : drawnStyleOf(props.widget) === 'full'
        ? DeviceCardCell
        : OWN[widgetId]
  return (
    <CellRowsContext.Provider value={props.h}>
      {Own ? <Own {...props} /> : <Cell {...props} />}
    </CellRowsContext.Provider>
  )
}

export const PageCell = memo(AnyCell, same)
