/**
 * RoomsSection — the CCU's rooms as one table, with the heating inside each room. A row's tap opens the
 * room (its channels, its heating groups and thermostats); the row menu renames it, edits its channels or
 * deletes it; the toolbar's `+` makes a room and its `⋯` a heating group. The heating no room holds is a
 * strip at the top of the section. Every write asks first.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { DataList, DataListRow, MenuRow } from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import {
  CcuRoomsResultSchema,
  HeatingOverviewSchema,
  type CcuRoom,
  type HeatingGroup,
} from '../ccu/ccu-schemas.js'
import { useCcuData } from '../ui/use-ccu-data.js'
import { Muted, ReadWarning } from './CcuUi.js'
import { SCREEN_GUTTER } from './ccu-tokens.js'
import { buildRoomTable, type RoomTableLabels } from './ccu-rooms-table.js'
import {
  heatingByRoom,
  roomHeatingCount,
  type HeatingPlacement,
  type RoomHeating,
} from './ccu-room-heating.js'
import { SectionRoot, screenStyles } from './CcuScreens.js'
import type { CcuSession } from './CcuSession.js'
import { withCcuName } from './CcuSession.js'
import { GroupSheet } from './HeatingPanel.js'
import { HeatingScreen } from './HeatingScreen.js'
import { useHeatingActions } from './heating-actions.js'
import { RoomScreen } from './RoomScreen.js'
import { ChannelsSheet, NameSheet } from './RoomSheets.js'
import { useRoomActions } from './room-actions.js'
import { useCcuT } from './use-ccu-t.js'
import { ROOM_RECALL_TIMEOUT_MS, type RoomPlace, type RoomsScreen } from './use-room-place.js'

type Form =
  | { readonly kind: 'create' }
  | { readonly kind: 'rename'; readonly room: CcuRoom }
  | { readonly kind: 'channels'; readonly room: CcuRoom }
  | { readonly kind: 'group'; readonly group: HeatingGroup | null }

const NO_HEATING: RoomHeating = { groups: [], thermostats: [] }

export function RoomsSection({
  session,
  place,
}: {
  readonly session: CcuSession
  readonly place: RoomPlace
}): React.JSX.Element {
  const t = useCcuT()
  const { trpc, integrationId } = session
  const input = useMemo(() => ({ integrationId }), [integrationId])
  const rooms = useCcuData(trpc, 'listCcuRooms', input, CcuRoomsResultSchema)
  const heating = useCcuData(trpc, 'listHeatingGroups', input, HeatingOverviewSchema)
  const roomActions = useRoomActions(trpc, integrationId, rooms.reload)
  const heatingActions = useHeatingActions(trpc, integrationId, heating.reload)
  const { value: placed, set: setPlace } = place
  // A room of another CCU is not this one's, whatever its id.
  const screen = placed?.integrationId === integrationId ? placed : null
  const setScreen = useCallback(
    (next: RoomsScreen | null): void => setPlace(next === null ? null : { ...next, integrationId }),
    [setPlace, integrationId],
  )
  const [form, setForm] = useState<Form | null>(null)

  const reloadRooms = rooms.reload
  const reloadHeating = heating.reload
  const reload = useCallback((): void => {
    reloadRooms()
    reloadHeating()
  }, [reloadRooms, reloadHeating])

  const roomList = rooms.data?.rooms
  const overview = heating.data
  const placement = useMemo<HeatingPlacement | null>(
    () =>
      roomList === undefined || overview === undefined ? null : heatingByRoom(roomList, overview),
    [roomList, overview],
  )

  const openRoom = screen?.kind === 'room' ? roomList?.find((r) => r.id === screen.id) : undefined
  // Only a list that ANSWERED says a room is gone.
  const gone = screen?.kind === 'room' && roomList !== undefined && openRoom === undefined
  useEffect(() => {
    if (gone) setScreen(null)
  }, [gone, setScreen])
  // The remembered page is on its way: the table does not show itself first, for a moment. Once the table has been
  // usable, the heating outside the rooms opens only when the person asks.
  const [late, setLate] = useState(false)
  const [recalls, setRecalls] = useState(true)
  const waiting =
    recalls &&
    !late &&
    screen?.kind === 'outside' &&
    placement === null &&
    rooms.error === null &&
    heating.error === null
  useEffect(() => {
    if (!waiting) return undefined
    const timer = setTimeout(() => setLate(true), ROOM_RECALL_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [waiting])
  const tableState =
    rooms.error !== null
      ? 'error'
      : roomList === undefined || !place.ready || waiting
        ? 'loading'
        : 'ready'
  const groupsError = overview?.groupsError ?? null
  const canNewGroup = overview !== undefined && groupsError === null

  const actions = [
    ...(roomList === undefined
      ? []
      : [
          {
            id: 'new-room',
            icon: 'plus',
            label: t('rooms.newRoom'),
            onPress: () => setForm({ kind: 'create' }),
          },
        ]),
    ...(canNewGroup
      ? [
          {
            id: 'new-group',
            icon: 'thermometer',
            label: t('heating.newGroup'),
            onPress: () => setForm({ kind: 'group', group: null }),
            overflow: true,
          },
        ]
      : []),
  ]

  const removeRoom = async (room: CcuRoom): Promise<void> => {
    const done = await roomActions.remove(room)
    if (done) setScreen(null)
  }

  const sheet = ((): React.ReactNode => {
    if (form === null) return null
    if (form.kind === 'create') {
      return (
        <NameSheet
          title={t('rooms.newRoom')}
          initial=""
          onClose={() => setForm(null)}
          onSave={async (name) => {
            if (await roomActions.create(name)) setForm(null)
          }}
        />
      )
    }
    if (form.kind === 'rename') {
      const { room } = form
      return (
        <NameSheet
          title={t('rooms.renameTitle')}
          initial={room.name}
          onClose={() => setForm(null)}
          onSave={async (name) => {
            if (await roomActions.rename(room, name)) setForm(null)
          }}
        />
      )
    }
    if (form.kind === 'channels') {
      const { room } = form
      return (
        <ChannelsSheet
          room={room}
          channels={rooms.data?.channels ?? []}
          onClose={() => setForm(null)}
          onSave={async (channels) => {
            if (await roomActions.saveChannels(room, channels)) setForm(null)
          }}
        />
      )
    }
    if (overview === undefined) return null
    const { group } = form
    return (
      <GroupSheet
        group={group}
        overview={overview}
        onClose={() => setForm(null)}
        onSave={async (draft) => {
          if (await heatingActions.save(group, draft)) setForm(null)
        }}
      />
    )
  })()

  const pushed = ((): React.ReactNode => {
    if (screen === null) return null
    if (screen.kind === 'outside') {
      if (!recalls || overview === undefined || placement === null) return null
      return (
        <HeatingScreen
          heating={placement.outside}
          overview={overview}
          onBack={() => setScreen(null)}
          onEditGroup={(group) => setForm({ kind: 'group', group })}
          onDeleteGroup={(group) => void heatingActions.remove(group)}
          onNewGroup={() => setForm({ kind: 'group', group: null })}
        />
      )
    }
    if (openRoom === undefined) return null
    return (
      <RoomScreen
        room={openRoom}
        heating={placement?.byRoom.get(openRoom.id) ?? NO_HEATING}
        heatingReady={placement !== null}
        groupsError={groupsError}
        onBack={() => setScreen(null)}
        onRename={() => setForm({ kind: 'rename', room: openRoom })}
        onDelete={() => void removeRoom(openRoom)}
        onEditChannels={() => setForm({ kind: 'channels', room: openRoom })}
        onEditGroup={(group) => setForm({ kind: 'group', group })}
        onDeleteGroup={(group) => void heatingActions.remove(group)}
        onNewGroup={() => setForm({ kind: 'group', group: null })}
      />
    )
  })()

  if (recalls && tableState === 'ready' && pushed === null) setRecalls(false)

  return (
    <View style={screenStyles.fill}>
      {pushed}
      {/* The table stays mounted under a pushed screen so its search and sort come back as they were. */}
      <View style={pushed === null ? screenStyles.fill : screenStyles.hidden}>
        <SectionRoot
          title={t('app.sections.rooms')}
          {...(roomList === undefined
            ? {}
            : {
                subtitle: withCcuName(session, t('app.rooms.subtitle', { count: roomList.length })),
              })}
          actions={actions}
          reload={reload}
          scroll={false}
        >
          <HeatingStrip
            error={heating.error}
            outside={placement?.outside}
            onOpen={() => {
              setRecalls(true)
              setScreen({ kind: 'outside' })
            }}
            onRetry={heating.reload}
          />
          <RoomsTable
            rows={roomList ?? []}
            placement={placement}
            state={tableState}
            error={rooms.error}
            onRetry={rooms.reload}
            onOpen={(room) => setScreen({ kind: 'room', id: room.id })}
            onRename={(room) => setForm({ kind: 'rename', room })}
            onChannels={(room) => setForm({ kind: 'channels', room })}
            onDelete={(room) => void removeRoom(room)}
            onCreate={() => setForm({ kind: 'create' })}
          />
        </SectionRoot>
      </View>
      {sheet}
    </View>
  )
}

/** The heating no room holds, at the top of the section: one row that opens it. */
function HeatingStrip({
  error,
  outside,
  onOpen,
  onRetry,
}: {
  readonly error: string | null
  readonly outside: RoomHeating | undefined
  readonly onOpen: () => void
  readonly onRetry: () => void
}): React.JSX.Element | null {
  const t = useCcuT()
  if (error !== null) {
    return (
      <View style={styles.strip}>
        <ReadWarning title={t('heating.loadFailed')} message={error} onRetry={onRetry} />
      </View>
    )
  }
  if (outside === undefined) return null
  return (
    <MenuRow
      label={t('app.rooms.heatingOutside')}
      icon="thermometer"
      onPress={onOpen}
      trailing={
        <Muted
          text={t('app.rooms.heatingOutsideSummary', {
            groups: outside.groups.length,
            thermostats: outside.thermostats.length,
          })}
        />
      }
      testID="ccu-heating-strip"
    />
  )
}

function RoomsTable({
  rows,
  placement,
  state,
  error,
  onRetry,
  onOpen,
  onRename,
  onChannels,
  onDelete,
  onCreate,
}: {
  readonly rows: readonly CcuRoom[]
  readonly placement: HeatingPlacement | null
  readonly state: 'loading' | 'error' | 'ready'
  readonly error: string | null
  readonly onRetry: () => void
  readonly onOpen: (room: CcuRoom) => void
  readonly onRename: (room: CcuRoom) => void
  readonly onChannels: (room: CcuRoom) => void
  readonly onDelete: (room: CcuRoom) => void
  readonly onCreate: () => void
}): React.JSX.Element {
  const t = useCcuT()
  const heatingOf = useCallback(
    (room: CcuRoom): RoomHeating | undefined => placement?.byRoom.get(room.id),
    [placement],
  )
  const labels = useMemo<RoomTableLabels>(
    () => ({
      name: t('app.rooms.col.name'),
      channels: t('app.rooms.col.channels'),
      heating: t('app.rooms.col.heating'),
      channelsText: (count) => t('app.rooms.channelsCount', { count }),
      heatingCount: (room) => roomHeatingCount(heatingOf(room)),
      heatingText: (room) => {
        const count = roomHeatingCount(heatingOf(room))
        return count === 0 ? null : t('app.rooms.heatingCount', { count })
      },
    }),
    [t, heatingOf],
  )
  const definition = useMemo(() => buildRoomTable(labels), [labels])
  const table = useDataTable(definition, rows)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )
  return (
    <DataList
      table={table}
      sortColumns={sortColumns}
      keyExtractor={(room: CcuRoom) => room.id}
      defaultOrder={(room: CcuRoom) => room.name}
      searchPlaceholder={t('app.rooms.search')}
      emptyText={t('rooms.none')}
      state={state}
      error={{ message: error ?? '', onRetry }}
      empty={{
        icon: 'house',
        title: t('rooms.none'),
        action: { label: t('rooms.newRoom'), onPress: onCreate },
      }}
      renderRow={(room: CcuRoom, fold) => (
        <DataListRow
          title={room.name}
          subtitle={fold.detail}
          thumbnail={{ glyph: 'house' }}
          onPress={() => onOpen(room)}
          menu={[
            {
              id: 'channels',
              label: t('rooms.editChannels'),
              icon: 'cpu',
              onPress: () => onChannels(room),
            },
            {
              id: 'rename',
              label: t('rooms.rename'),
              icon: 'pencil',
              onPress: () => onRename(room),
            },
            {
              id: 'delete',
              label: t('rooms.delete'),
              icon: 'trash',
              destructive: true,
              onPress: () => onDelete(room),
            },
          ]}
        />
      )}
    />
  )
}

const styles = StyleSheet.create({
  strip: { padding: SCREEN_GUTTER },
})
