/**
 * One page of a dashboard, live: its grid over the tiles of its devices. The tiles, the rooms and the
 * conditions are read together, and each widget is handed only what it draws.
 */
import { DASHBOARD_COLUMNS, type DashboardPage } from '@dominevo/types/client'
import { useKitFrameActive, useKitTheme } from '@dominevo/viewer-kit'
import {
  type Dispatch,
  type ReactElement,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import {
  type AutoWidgets,
  AutoWidgetsContext,
  autoItemsOf,
  useAutoWidgetsRead,
} from '../../dashboards/data/auto-widgets'
import { usePeopleRead } from '../../dashboards/data/people'
import type { DashboardsPort } from '../../dashboards/data/port'
import { type Rooms, roomIdOf, useRoomsRead } from '../../dashboards/data/rooms'
import { useJudgedVerdicts } from '../../dashboards/data/use-verdicts'
import { useWidgetTiles } from '../../dashboards/data/widget-tiles'
import { breakpointOf } from '../../dashboards/model/breakpoints'
import { layoutFor } from '../../dashboards/model/derive'
import { conditionsOf, hiddenOn, shownLayout, widgetsOf } from '../../dashboards/model/visibility'
import { devicesOf } from '../../dashboards/model/widget-name'
import type { Commander } from '../commands/use-commander'
import { drawnDeviceOf, toldDevicesOf } from '../map/widget'
import { PERSON } from '../native-host'
import { StaleNote } from '../StaleNote'
import { DeviceSheet } from '../sheet/DeviceSheet'
import {
  membersOf,
  type SheetMembers,
  sameMembers,
  useChildIds,
  useSheetChildren,
} from '../sheet/use-sheet-children'
import { useSignedInId } from '../use-signed-in'
import { useWords } from '../words'
import { ChipStrip } from './ChipStrip'
import { type CellDevice, PageCell } from './PageCell'
import { PageGrid } from './PageGrid'
import { PageSentence } from './PageSentence'
import { type ShadesChoice, ShadesSheet } from './ShadesSheet'
import { sentenceScope } from './sentence-scope'
import { useChips } from './use-chips'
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
  /** The device whose sheet is open: one at a time. */
  readonly sheet: number | null
  readonly onSheet: Dispatch<SetStateAction<number | null>>
  /** The other pages of the dashboard, by id: what a tap may open. */
  readonly pageTitles: ReadonlyMap<string, string>
  readonly onPage: (pageId: string) => void
}

/** The layout of this screen without what is hidden from it. */
function useShownLayout(
  page: DashboardPage,
  width: number,
  judge: DashboardsPort['judgeConditions'],
  isEmpty: AutoWidgets['isEmpty'],
) {
  const callerId = useSignedInId()
  const breakpoint = breakpointOf(width)
  const conditions = useMemo(() => conditionsOf(page), [page])
  const verdictOf = useJudgedVerdicts(PERSON, conditions, judge)
  const columns = DASHBOARD_COLUMNS[breakpoint]
  const layout = useMemo(() => {
    const looker = { breakpoint, callerId, verdictOf, isEmpty }
    const stored = layoutFor(page, breakpoint).layout
    return shownLayout(stored, hiddenOn(page, looker), columns)
  }, [page, breakpoint, columns, callerId, verdictOf, isEmpty])
  return { layout, columns }
}

export function DashboardPageView(props: DashboardPageViewProps): ReactElement {
  const { page, judge, old, since, commander, sheet, onSheet, pageTitles, onPage: turnTo } = props
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const window = useWindowDimensions()
  const [measured, setMeasured] = useState<number | null>(null)
  const width = measured ?? window.width - 2 * spacing.lg
  const widgets = useMemo(() => widgetsOf(page), [page])
  const rooms: Rooms = useRoomsRead(PERSON, widgets)
  const own = useMemo(() => devicesOf(page), [page])
  const onPage = useMemo(() => [...own, ...rooms.deviceIds], [own, rooms.deviceIds])
  const household = usePeopleRead(PERSON, widgets)
  // What the hub works out for the automatic lists and computed values, asked in one call.
  const autoItems = useMemo(() => autoItemsOf(widgets), [widgets])
  const auto = useAutoWidgetsRead(PERSON, autoItems)
  const childIds = useChildIds(onPage)
  // The devices of the group whose sheet is open: read with the page, so that they are commanded as
  // any of its devices, and no longer once the sheet is another one.
  const [named, setNamed] = useState<SheetMembers | null>(null)
  const members = membersOf(sheet, named)
  const others = useMemo(
    () => [...rooms.deviceIds, ...household.deviceIds, ...auto.deviceIds, ...childIds, ...members],
    [rooms.deviceIds, household.deviceIds, auto.deviceIds, childIds, members],
  )
  const tiles = useWidgetTiles(PERSON, own, others)
  const { layout, columns } = useShownLayout(page, window.width, judge, auto.isEmpty)
  const byId = useMemo(() => new Map(widgets.map((one) => [one.id, one] as const)), [widgets])
  const behind = useReadBefore(since)
  const stale = old || behind || tiles.stale || rooms.stale
  const current = useMemo(() => ({ ...tiles, stale }), [tiles, stale])
  const { outcomes, question, ask, keyed, show, leave, dismiss } = commander
  useEffect(
    () => show({ pageId: page.id, tiles: current }),
    [show, page.id, current, outcomes, question],
  )
  useEffect(() => () => leave(page.id), [leave, page.id])

  // One sheet: a second press while it opens changes nothing.
  const openSheet = useCallback((id: number) => onSheet((open) => open ?? id), [onSheet])
  const closeSheet = useCallback(() => {
    onSheet(null)
    dismiss()
  }, [onSheet, dismiss])
  const inside = useSheetChildren(sheet, tiles, dismiss, members)
  const nameMembers = useCallback(
    (ids: readonly number[]) => {
      if (sheet === null) return
      const next = { of: sheet, ids }
      setNamed((before) => (sameMembers(before, next) ? before : next))
    },
    [sheet],
  )
  const looking = useKitFrameActive()
  const opened = sheet === null ? undefined : tiles.tileOf(sheet)
  // The device went, or nobody is looking.
  const over = opened !== undefined && (!looking || opened.status !== 'ok')
  useEffect(() => {
    if (over) closeSheet()
  }, [over, closeSheet])
  // Another page or dashboard: the sheet does not follow.
  useEffect(() => () => onSheet(null), [onSheet])

  // Stable, so that no cell is drawn again because the screen above was.
  const turn = useRef(turnTo)
  turn.current = turnTo
  const goTo = useCallback((pageId: string) => turn.current(pageId), [])
  const [shades, setShades] = useState<ShadesChoice | null>(null)
  const listShades = useCallback(
    (room: string, deviceIds: readonly number[]) => setShades({ room, deviceIds }),
    [],
  )
  const listDevices = useCallback(
    (title: string, deviceIds: readonly number[]) => setShades({ title, deviceIds }),
    [],
  )
  const chips = useChips(page, tiles, stale, outcomes)

  const renderWidget = useCallback(
    (id: string, w: number, h: number): ReactNode => {
      const widget = byId.get(id)
      if (!widget) return null
      const roomId = roomIdOf(widget)
      const room = roomId === undefined ? NO_ROOM : rooms.readOf(roomId)
      const deviceId = drawnDeviceOf({ widget })
      const ofHouse = household.readOf(widget)
      const ids =
        room.status === 'ok'
          ? room.room.deviceIds
          : widget.widgetId === 'people' && ofHouse.status === 'ok'
            ? ofHouse.people.flatMap((person) => person.deviceIds)
            : widget.widgetId === 'auto-list'
              ? auto.rowsOf(widget.id).map((row) => row.deviceId)
              : toldDevicesOf(widget)
      const devices = ids.map(
        (one): CellDevice => ({
          deviceId: one,
          read: tiles.tileOf(one),
          command: outcomes.get(one)?.status,
        }),
      )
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
          onOpen={openSheet}
          tapTitle={widget.tap?.kind === 'page' ? pageTitles.get(widget.tap.pageId) : undefined}
          onPage={goTo}
          onShades={listShades}
          onList={listDevices}
          onReload={tiles.reload}
          onKey={keyed}
        />
      )
    },
    [
      byId,
      rooms,
      household,
      auto,
      tiles,
      stale,
      outcomes,
      ask,
      keyed,
      openSheet,
      pageTitles,
      goTo,
      listShades,
      listDevices,
    ],
  )

  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.md }
  // Values from before say nothing: "everything closed" may no longer be so.
  const scope = stale ? null : sentenceScope(layout, byId, rooms, tiles.tileOf)
  const empty = widgets.length === 0 ? 'emptyPage' : 'tile.allHidden'
  const noted = !old && tiles.stale && tiles.connected
  return (
    <View onLayout={(event) => setMeasured(event.nativeEvent.layout.width)}>
      {noted ? <StaleNote onRetry={tiles.reload} /> : null}
      <ChipStrip chips={chips} atTop={!noted} onRun={ask} onOpen={openSheet} onList={listDevices} />
      {scope ? <PageSentence scope={scope} tileOf={tiles.tileOf} width={width} /> : null}
      {layout.sections.every((section) => section.widgets.length === 0) ? (
        <Text style={quiet}>{text(`dashboardsApp.${empty}`)}</Text>
      ) : (
        <AutoWidgetsContext.Provider value={auto}>
          <PageGrid
            page={page}
            layout={layout}
            columns={columns}
            width={width}
            renderWidget={renderWidget}
          />
        </AutoWidgetsContext.Provider>
      )}
      {shades !== null && looking ? (
        <ShadesSheet
          choice={shades}
          tileOf={tiles.tileOf}
          onChoose={(id) => {
            setShades(null)
            openSheet(id)
          }}
          onClose={() => setShades(null)}
        />
      ) : null}
      {sheet !== null && opened?.status === 'ok' && looking ? (
        <DeviceSheet
          key={sheet}
          deviceId={sheet}
          tile={opened.tile}
          connected={tiles.connected}
          stale={stale}
          commander={commander}
          onClose={closeSheet}
          inside={inside}
          onMembers={nameMembers}
        />
      ) : null}
    </View>
  )
}
