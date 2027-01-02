/**
 * What adds tiles to a section: the devices of its room or of the whole house, or a widget, each drawn
 * as the tile it would be. Several are chosen and added together, at the end of the section and in the
 * draft only. Nothing here commands a device, and a style is chosen afterwards, on the tile.
 */
import type { DashboardWidget } from '@dominevo/types/client'
import { FilterChips, Icon, SearchField, useKitIsAdmin, useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, type ReactNode, useMemo, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { DemoContext } from '../../../dashboards/data/demo'
import { useRooms } from '../../../dashboards/data/rooms'
import { useWidgetTiles } from '../../../dashboards/data/widget-tiles'
import { deviceWidgetOf } from '../../../dashboards/model/device-start'
import type { DraftEdit } from '../../../dashboards/model/draft'
import type { GridSize } from '../../../dashboards/model/layout'
import { startSizeOfWidget, startWidgetOf } from '../../../dashboards/model/widget-start'
import { Button } from '../../kit-parts'
import { PERSON } from '../../native-host'
import { GRID_GAP } from '../../tiles/grid'
import { useWords } from '../../words'
import { EditSheet } from '../EditSheet'
import { scaleOfTile } from '../sizes'
import { TilePreview } from '../TilePreview'
import type { ArrangedPage } from '../tile-sheets'
import {
  type Candidate,
  candidatesIn,
  candidatesOf,
  endPlaces,
  matching,
  pageOf,
} from './candidates'
import { FittedTiles } from './FittedTiles'
import { listedSizeOf, listedStartOf } from './listed-start'
import { useCandidateNames } from './use-candidate-names'
import { type OfferedWidgetId, widgetOffersFor } from './widget-offers'

type Scope = 'room' | 'house' | 'widgets'

/** What was chosen, as it will be added. */
interface Pick {
  readonly key: string
  readonly widget: DashboardWidget
  readonly size: GridSize
}

/**
 * What is asked of nobody for a list: a chart of a day and the whole card are styles a person chooses
 * afterwards, on the tile, where the hub is asked whether they may have them.
 */
const PLAIN_OFFER = { readsHistory: false, readsCard: false, hasRemote: false } as const
const RING = 2
const NO_CANDIDATES: readonly Candidate[] = []

interface AddSheetProps {
  readonly page: ArrangedPage
  readonly sectionId: string
  readonly edit: (edit: DraftEdit) => void
  readonly onClose: () => void
}

interface ChoiceProps {
  readonly label: string
  readonly chosen: boolean
  readonly onPress: () => void
  readonly testID: string
  readonly children: ReactNode
}

/** One preview: a tap chooses it or lets it go, and nothing under the tap is reached. */
function Choice({ label, chosen, onPress, testID, children }: ChoiceProps): ReactElement {
  const { colors, radius, spacing } = useKitTheme()
  const round = radius.tile ?? radius.xl
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: chosen }}
      onPress={onPress}
    >
      {children}
      {chosen ? (
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            borderWidth: RING,
            borderColor: colors.primary,
            borderRadius: round,
            alignItems: 'flex-end',
            pointerEvents: 'none',
          }}
        >
          <View
            style={{
              margin: spacing.sm,
              width: 20,
              height: 20,
              borderRadius: 10,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.primary,
            }}
          >
            <Icon name="check" size={14} color={colors.primaryForeground} />
          </View>
        </View>
      ) : null}
    </Pressable>
  )
}

export function AddSheet({ page, sectionId, edit, onClose }: AddSheetProps): ReactElement {
  const { colors, spacing, radius, typography } = useKitTheme()
  const text = useWords()
  const isAdmin = useKitIsAdmin()
  const section = page.sections.find(({ id }) => id === sectionId)
  const placed = page.layout.sections.find(({ id }) => id === sectionId)
  const columns = placed?.w ?? page.columns
  const listed = useRooms(PERSON)
  const sections = listed.data
  const roomId = section?.locationId
  const room =
    roomId === undefined ? undefined : sections?.locations.find(({ id }) => id === roomId)
  const [asked, setAsked] = useState<Scope>(roomId === undefined ? 'house' : 'room')
  // The room is gone, has nothing for this person or is not read yet: the house is what is looked in.
  const scope: Scope = asked === 'room' && !room ? 'house' : asked
  const [query, setQuery] = useState('')
  const [turned, setTurned] = useState(0)
  const [picks, setPicks] = useState<readonly Pick[]>([])

  const candidates = useMemo(() => {
    if (!sections || scope === 'widgets') return NO_CANDIDATES
    return scope === 'room' && roomId !== undefined
      ? (candidatesIn(sections, roomId) ?? NO_CANDIDATES)
      : candidatesOf(sections)
  }, [sections, scope, roomId])
  const searched = query.trim() !== ''
  const ids = useMemo(() => candidates.map(({ id }) => id), [candidates])
  const names = useCandidateNames(ids, searched && scope !== 'widgets')
  const found = useMemo(() => {
    if (!searched) return candidates
    const { read } = names
    return read.status === 'ok' ? matching(candidates, ({ id }) => read.nameOf(id), query) : []
  }, [candidates, names, searched, query])
  const { shown, page: at, pages } = pageOf(found, turned)
  // Only the devices of the results on screen are read, together, as a page reads its own.
  const shownIds = useMemo(() => shown.map(({ deviceId }) => deviceId), [shown])
  const tiles = useWidgetTiles(PERSON, shownIds, [])
  const draw = useMemo(() => page.drawWith(tiles.tileOf), [page, tiles.tileOf])
  // A device keeps the widget it is previewed as: what is chosen is what was looked at.
  const drafted = useRef(new Map<number, DashboardWidget>())
  const widgetOf = (deviceId: number): DashboardWidget => {
    const before = drafted.current.get(deviceId)
    if (before) return before
    const made = deviceWidgetOf(deviceId)
    drafted.current.set(deviceId, made)
    return made
  }
  const offered = useRef(new Map<OfferedWidgetId, DashboardWidget>())
  const offerOf = (id: OfferedWidgetId): DashboardWidget => {
    const before = offered.current.get(id)
    if (before) return before
    const made = startWidgetOf(id)
    offered.current.set(id, made)
    return made
  }

  const toggle = (pick: Pick): void =>
    setPicks((before) =>
      before.some(({ key }) => key === pick.key)
        ? before.filter(({ key }) => key !== pick.key)
        : [...before, pick],
    )
  const isChosen = (key: string): boolean => picks.some((one) => one.key === key)
  const add = (): void => {
    const places = endPlaces(
      placed?.widgets ?? [],
      picks.map(({ size }) => size),
      columns,
    )
    picks.forEach(({ widget, size }, i) => {
      const to = places[i]
      edit({
        type: 'add-widget',
        sectionId,
        widget,
        size,
        ...(to && { at: { breakpoint: page.breakpoint, to } }),
      })
    })
    onClose()
  }

  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.md }
  const { step, row } = page.steps
  const holder = (key: string): ReactElement => (
    <View
      key={key}
      testID="add-reading"
      style={{
        width: 2 * step - GRID_GAP,
        height: row - GRID_GAP,
        borderRadius: radius.tile ?? radius.xl,
        backgroundColor: colors.surface,
      }}
    />
  )
  const again = (label: string, retry: () => void): ReactElement => (
    <View style={{ gap: spacing.md, alignItems: 'flex-start' }}>
      <Text accessibilityRole="alert" style={quiet}>
        {label}
      </Text>
      <Button label={text('dashboardsApp.retry')} kind="secondary" onPress={retry} />
    </View>
  )

  const devices = (): ReactNode => {
    // Not answered is not "no devices": each is said as what it is.
    if (!sections) {
      return listed.isError ? (
        again(text('dashboardsApp.add.failed'), () => void listed.refetch())
      ) : (
        <Text style={quiet}>{text('dashboardsApp.add.reading')}</Text>
      )
    }
    if (candidates.length === 0) return <Text style={quiet}>{text('dashboardsApp.add.none')}</Text>
    if (searched && names.read.status === 'failed') {
      return again(text('dashboardsApp.add.failed'), names.reload)
    }
    if (searched && names.read.status !== 'ok') {
      return <Text style={quiet}>{text('dashboardsApp.add.searching')}</Text>
    }
    if (found.length === 0) {
      return <Text style={quiet}>{text('dashboardsApp.add.noMatch', { query: query.trim() })}</Text>
    }
    const reads = shown.map((one) => ({ one, read: tiles.tileOf(one.deviceId) }))
    const unread = reads.filter(({ read }) => read.status === 'failed').length
    return (
      <>
        {unread > 0
          ? again(text('dashboardsApp.add.someFailed', { count: unread }), tiles.reload)
          : null}
        <FittedTiles page={page}>
          {reads.map(({ one, read }) => {
            if (read.status === 'pending') return holder(`r${one.id}`)
            // Gone since it was listed, or not read: nothing of it can be shown.
            if (read.status !== 'ok') return null
            const start = listedStartOf(widgetOf(one.deviceId), read.tile, PLAIN_OFFER)
            const size = listedSizeOf(scaleOfTile(start.widget, read.tile, start.style), columns)
            const key = `d${one.id}`
            return (
              <Choice
                key={key}
                testID={`add-device-${one.id}`}
                label={read.tile.name}
                chosen={isChosen(key)}
                onPress={() => toggle({ key, widget: start.widget, size })}
              >
                <TilePreview page={page} widget={start.widget} size={size} draw={draw} />
              </Choice>
            )
          })}
        </FittedTiles>
        {pages > 1 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Button
              label={text('dashboardsApp.add.previous')}
              kind="secondary"
              disabled={at === 0}
              onPress={() => setTurned(at - 1)}
            />
            <Text style={[quiet, { flex: 1, textAlign: 'center' }]}>
              {text('dashboardsApp.add.pageOf', { page: at + 1, pages })}
            </Text>
            <Button
              label={text('dashboardsApp.add.next')}
              kind="secondary"
              disabled={at === pages - 1}
              onPress={() => setTurned(at + 1)}
            />
          </View>
        ) : null}
      </>
    )
  }

  const widgets = (): ReactNode => {
    const named = widgetOffersFor(isAdmin).map((id) => ({
      id,
      name: text(`dashboardsApp.add.widget.${id}`),
    }))
    const kinds = matching(named, ({ name }) => name, query)
    if (kinds.length === 0) {
      return <Text style={quiet}>{text('dashboardsApp.add.noMatch', { query: query.trim() })}</Text>
    }
    return (
      <FittedTiles page={page}>
        {kinds.map(({ id, name }) => {
          const widget = offerOf(id)
          const size = startSizeOfWidget(widget)
          if (size === null) return null
          const key = `w${id}`
          return (
            <Choice
              key={key}
              testID={`add-widget-${id}`}
              label={name}
              chosen={isChosen(key)}
              onPress={() => toggle({ key, widget, size })}
            >
              {/* What it could say, from an invented house: it is not on the page yet. */}
              <DemoContext.Provider value={true}>
                <TilePreview page={page} widget={widget} size={size} />
              </DemoContext.Provider>
            </Choice>
          )
        })}
      </FittedTiles>
    )
  }

  const scopes = [
    ...(room ? [{ id: 'room', label: room.name }] : []),
    { id: 'house', label: text('dashboardsApp.add.scope.house') },
    { id: 'widgets', label: text('dashboardsApp.add.scope.widgets') },
  ]
  const look = (next: Scope): void => {
    setAsked(next)
    setTurned(0)
  }
  return (
    <EditSheet
      title={text('dashboardsApp.add.title')}
      testID="add-sheet"
      onClose={onClose}
      done={{
        label:
          picks.length === 0
            ? text('dashboardsApp.add.confirmNone')
            : text('dashboardsApp.add.confirm', { count: picks.length }),
        disabled: picks.length === 0,
        onPress: add,
      }}
      head={
        <>
          <SearchField
            value={query}
            placeholder={text('dashboardsApp.add.search')}
            onChange={(next) => {
              setQuery(next)
              setTurned(0)
            }}
          />
          <FilterChips
            mode="single"
            options={scopes}
            selected={[scope]}
            // A second press on the one chosen changes nothing: one of them is always looked in.
            onChange={([next]) => {
              if (next === 'room' || next === 'house' || next === 'widgets') look(next)
            }}
          />
        </>
      }
    >
      {scope === 'widgets' ? widgets() : devices()}
    </EditSheet>
  )
}
