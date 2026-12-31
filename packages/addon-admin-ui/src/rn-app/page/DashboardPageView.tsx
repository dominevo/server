/**
 * One page of a dashboard, live: its grid over the tiles of its devices. The tiles, the rooms and the
 * conditions are read together, and each widget is handed only what it draws.
 */
import { DASHBOARD_COLUMNS, type DashboardPage } from '@dominevo/types/client'
import { useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import type { DashboardsPort } from '../../dashboards/data/port'
import { type Rooms, roomIdOf, useRoomsRead } from '../../dashboards/data/rooms'
import { useJudgedVerdicts } from '../../dashboards/data/use-verdicts'
import { useWidgetTiles } from '../../dashboards/data/widget-tiles'
import { breakpointOf } from '../../dashboards/model/breakpoints'
import { layoutFor } from '../../dashboards/model/derive'
import { conditionsOf, hiddenOn, shownLayout, widgetsOf } from '../../dashboards/model/visibility'
import { devicesOf } from '../../dashboards/model/widget-name'
import type { Commander } from '../commands/use-commander'
import { drawnDeviceOf } from '../map/widget'
import { PERSON } from '../native-host'
import { StaleNote } from '../StaleNote'
import { useSignedInId } from '../use-signed-in'
import { useWords } from '../words'
import { type CellDevice, PageCell } from './PageCell'
import { PageGrid } from './PageGrid'
import { useReadBefore } from './use-return'

const NO_ROOM = { status: 'nothing' } as const

interface DashboardPageViewProps {
  readonly page: DashboardPage
  readonly judge: DashboardsPort['judgeConditions']
  /** The dashboard itself could not be read again, or the hub is away. */
  readonly old: boolean
  /** When the app was last looked at again: what was read before is old. */
  readonly since: number | null
  readonly commander: Commander
}

/** The layout of this screen without what is hidden from it. */
function useShownLayout(
  page: DashboardPage,
  width: number,
  judge: DashboardsPort['judgeConditions'],
) {
  const callerId = useSignedInId()
  const breakpoint = breakpointOf(width)
  const conditions = useMemo(() => conditionsOf(page), [page])
  const verdictOf = useJudgedVerdicts(PERSON, conditions, judge)
  const columns = DASHBOARD_COLUMNS[breakpoint]
  const layout = useMemo(() => {
    const looker = { breakpoint, callerId, verdictOf, isEmpty: () => false }
    const stored = layoutFor(page, breakpoint).layout
    return shownLayout(stored, hiddenOn(page, looker), columns)
  }, [page, breakpoint, columns, callerId, verdictOf])
  return { layout, columns }
}

export function DashboardPageView(props: DashboardPageViewProps): ReactElement {
  const { page, judge, old, since, commander } = props
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const window = useWindowDimensions()
  const [measured, setMeasured] = useState<number | null>(null)
  const width = measured ?? window.width - 2 * spacing.lg
  const widgets = useMemo(() => widgetsOf(page), [page])
  const lights = useMemo(() => widgets.filter((one) => one.widgetId === 'room-lights'), [widgets])
  const rooms: Rooms = useRoomsRead(PERSON, lights)
  const own = useMemo(() => devicesOf(page), [page])
  const tiles = useWidgetTiles(PERSON, own, rooms.deviceIds)
  const { layout, columns } = useShownLayout(page, window.width, judge)
  const byId = useMemo(() => new Map(widgets.map((one) => [one.id, one] as const)), [widgets])
  const behind = useReadBefore(since)
  const stale = old || behind || tiles.stale || rooms.stale
  const current = useMemo(() => ({ ...tiles, stale }), [tiles, stale])
  const { outcomes, question, ask, show, leave } = commander
  useEffect(
    () => show({ pageId: page.id, tiles: current }),
    [show, page.id, current, outcomes, question],
  )
  useEffect(() => () => leave(page.id), [leave, page.id])

  const renderWidget = useCallback(
    (id: string, w: number, h: number): ReactNode => {
      const widget = byId.get(id)
      if (!widget) return null
      const roomId = roomIdOf(widget)
      const room = roomId === undefined ? NO_ROOM : rooms.readOf(roomId)
      const deviceId = drawnDeviceOf({ widget })
      const ids =
        room.status === 'ok' ? room.room.deviceIds : deviceId === undefined ? [] : [deviceId]
      const devices = ids.map((one): CellDevice => ({ deviceId: one, read: tiles.tileOf(one) }))
      const command = deviceId === undefined ? undefined : outcomes.get(deviceId)?.status
      const running = ids.filter((one) => outcomes.get(one)?.status === 'running').join(',')
      return (
        <PageCell
          widget={widget}
          w={w}
          h={h}
          devices={devices}
          room={room}
          stale={stale}
          command={command}
          running={running}
          onCommand={ask}
        />
      )
    },
    [byId, rooms, tiles, stale, outcomes, ask],
  )

  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.md }
  const empty = widgets.length === 0 ? 'emptyPage' : 'tile.allHidden'
  return (
    <View onLayout={(event) => setMeasured(event.nativeEvent.layout.width)}>
      {!old && tiles.stale && tiles.connected ? <StaleNote onRetry={tiles.reload} /> : null}
      {layout.sections.every((section) => section.widgets.length === 0) ? (
        <Text style={quiet}>{text(`dashboardsApp.${empty}`)}</Text>
      ) : (
        <PageGrid
          page={page}
          layout={layout}
          columns={columns}
          width={width}
          renderWidget={renderWidget}
        />
      )}
    </View>
  )
}
