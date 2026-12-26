/**
 * InboxTab — the History section: the PERSON's own notifications (planning#1426), read through
 * `notificationOwnHistory`. The group chips and the search, with the Filters button in it, sit under the tabs and
 * all of them are applied by the hub; the list pages by cursor, grouped by day, in the view the person chose
 * (planning#1600: compact or expanded, remembered). Marking and
 * deleting are optimistic with rollback, and an entry that was shown on screen is marked read (`use-read-on-view`):
 * it stays in its place, the Unread filter included, until the next reload or filter change. No camera filter, no
 * rule filter, no tags, no sort by priority.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { FlatList, ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  EmptyState,
  useConfirm,
  useKitFrameActive,
  useKitTheme,
  type DataListMenuItem,
  type KitHeaderAction,
} from '@dominevo/viewer-kit'
import { ActionSheet, ErrorState, kitScrollBottomPadding, useKitBottomInset } from './kit24.js'
import { InboxCard, type InboxCardProps } from './InboxCard.js'
import type { InboxItemProps } from './InboxCardParts.js'
import { InboxDetailSheet } from './InboxDetail.js'
import { InboxFilterSheet } from './InboxFilterSheet.js'
import { InboxMoment } from './InboxMoment.js'
import { InboxRow } from './InboxRow.js'
import { InboxSearch } from './InboxSearch.js'
import { InboxSelectActions, InboxSelectBar } from './InboxSelectBar.js'
import { useInboxList, useInboxMarks, useInboxUnread, useInboxWrites } from './inbox-api.js'
import {
  DEFAULT_INBOX_FILTERS,
  groupByDay,
  groupUnread,
  hasActiveFilter,
  inboxQueryKey,
  sheetFilterCount,
  toggleSelected,
  type InboxDay,
  type InboxFilters,
} from './inbox-model.js'
import type { InboxEntry } from './inbox-schemas.js'
import type { NcCamera } from './nc-model.js'
import { ActionButton, BlockSkeleton, Muted, SectionRoot } from './NcUi.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'
import { useGroupLooks, type GroupLooks } from './group-looks.js'
import { entryName } from './inbox-detail-model.js'
import { INBOX_LAYOUTS, useInboxLayout } from './inbox-layout.js'
import { viewActions } from './inbox-view-actions.js'
import { FaceChip, RowSwipe } from './kit-33.js'
import { GroupAvatar } from './GroupAvatar.js'
import { useRefreshOnReturn } from './use-refresh-on-return.js'
import { useReadOnView } from './use-read-on-view.js'

const SEARCH_DEBOUNCE_MS = 350

/** Wider than this a picture over the full width of a card would fill a desktop window. */
const LIST_MAX_WIDTH = 720
/** The face on a group chip: the kit gives it 18 pt. */
const CHIP_FACE = 18

type Row =
  | { readonly kind: 'day'; readonly day: InboxDay }
  | {
      readonly kind: 'entry'
      readonly entry: InboxEntry
      /** Where it stands in its day: the compact view draws a day as one block, the timeline as one line. */
      readonly first: boolean
      readonly last: boolean
    }

const rowIds = (row: Row): readonly string[] => (row.kind === 'entry' ? [row.entry.id] : [])
const KEEP_PLACE = { minIndexForVisible: 0 } as const

export function InboxTab({
  cameras,
  initialRef,
  initialGroupId = null,
  isAdmin,
}: {
  /** Whether the person may try to delete any stored file (the old Activity rule). */
  readonly isAdmin: boolean
  readonly cameras: readonly NcCamera[] | undefined
  /** The group the list opens on (the group page's "history" link). */
  readonly initialGroupId?: string | null
  /** A `delivery:<ref>` open target: that entry opens on top of the list. */
  readonly initialRef: string | null
}): React.JSX.Element {
  const t = useNcT()
  const language = useNcLanguage()
  const { colors } = useKitTheme()
  const confirm = useConfirm()
  const [filters, setFilters] = useState<InboxFilters>({
    ...DEFAULT_INBOX_FILTERS,
    groupId: initialGroupId,
  })
  const [searchText, setSearchText] = useState('')
  const [layout, setLayout] = useInboxLayout()
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<readonly string[]>([])
  const [sheet, setSheet] = useState(false)
  /** The file picked on a card, kept while the card is off screen. */
  const [picked, setPicked] = useState<ReadonlyMap<string, string>>(new Map())
  /** The one entry whose clip or sound plays. */
  const [playing, setPlaying] = useState<string | null>(null)
  const [menuFor, setMenuFor] = useState<InboxEntry | null>(null)
  const [open, setOpen] = useState<
    { readonly entry: InboxEntry } | { readonly ref: string } | null
  >(initialRef === null ? null : { ref: initialRef })

  const marks = useInboxMarks()
  const list = useInboxList(filters, marks)
  const { paging, setPaging } = list
  const counts = useInboxUnread(marks)
  const writes = useInboxWrites(
    paging,
    setPaging,
    counts.set,
    filters.order,
    inboxQueryKey(filters),
    marks,
    list.reload,
  )

  const groupIds = useMemo(
    () => [
      ...(counts.unread.kind === 'ready' ? counts.unread.groups.map((g) => g.groupId) : []),
      ...paging.entries.flatMap((e) => (e.group === undefined ? [] : [e.group.id])),
    ],
    [counts.unread, paging.entries],
  )
  const looks = useGroupLooks(groupIds, isAdmin)

  const readOnView = useReadOnView<Row>({
    entries: paging.entries,
    idsOf: rowIds,
    send: writes.markSeen,
    listKey: list.listKey,
    canGrow: paging.nextCursor !== null,
    selecting,
    covered: open !== null || menuFor !== null || sheet,
    onShown: (ids) => setPlaying((id) => (id !== null && ids.includes(id) ? id : null)),
  })
  const frameActive = useKitFrameActive()
  // Nothing plays under a page, while choosing, or in an app that was left.
  useEffect(() => {
    if (!frameActive || open !== null || selecting) setPlaying(null)
  }, [frameActive, open, selecting])
  /** The person's own marking: what they set to unread stays unread for this visit. */
  const markByHand = (entries: readonly InboxEntry[], read: boolean): Promise<boolean> => {
    if (!read) readOnView.keepUnread(entries.map((e) => e.id))
    return writes.mark(entries, read)
  }

  // The search reaches the hub a moment after the last keystroke.
  useEffect(() => {
    const id = setTimeout(
      () => setFilters((f) => (f.search === searchText ? f : { ...f, search: searchText })),
      SEARCH_DEBOUNCE_MS,
    )
    return () => clearTimeout(id)
  }, [searchText])

  const cameraNames = useMemo(() => new Map((cameras ?? []).map((c) => [c.id, c.name])), [cameras])
  const placeOf = useCallback(
    (e: InboxEntry): string | null =>
      (e.deviceId === undefined ? undefined : cameraNames.get(e.deviceId)) ?? e.ruleName ?? null,
    [cameraNames],
  )
  const sourceOf = (e: InboxEntry): string => placeOf(e) ?? t('app.inbox.detail.unknownSource')
  const timeOf = useCallback(
    (at: number): string =>
      new Date(at).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' }),
    [language],
  )

  const rows = useMemo<readonly Row[]>(
    () =>
      groupByDay(paging.entries, Date.now()).flatMap((day): Row[] => [
        { kind: 'day', day },
        ...day.entries.map(
          (entry, at): Row => ({
            kind: 'entry',
            entry,
            first: at === 0,
            last: at === day.entries.length - 1,
          }),
        ),
      ]),
    [paging.entries],
  )
  const dayLabel = (day: InboxDay): string =>
    day.kind === 'today'
      ? t('app.inbox.today')
      : day.kind === 'yesterday'
        ? t('app.inbox.yesterday')
        : new Date(day.at).toLocaleDateString(language, {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          })

  const flushSeen = readOnView.flush
  const refresh = useCallback((): void => {
    flushSeen()
    list.reload()
    counts.reload()
  }, [flushSeen, list, counts])
  useRefreshOnReturn(frameActive, selecting || open !== null || menuFor !== null || sheet, refresh)

  const stopSelecting = (): void => {
    setSelecting(false)
    setSelected([])
  }
  const selectedEntries = paging.entries.filter((e) => selected.includes(e.id))

  const openEntry = (entry: InboxEntry): void => {
    if (selecting) {
      setSelected((s) => toggleSelected(s, entry.id))
      return
    }
    setOpen({ entry })
    if (entry.read === false) void writes.mark([entry], true)
  }

  const askDelete = async (entries: readonly InboxEntry[]): Promise<boolean> => {
    const ok = await confirm({
      title: t('app.inbox.deleteTitle', { count: entries.length }),
      message: t('app.inbox.deleteMessage'),
      confirmLabel: t('app.inbox.delete'),
      destructive: true,
    })
    return ok && (await writes.remove(entries))
  }

  const actions: readonly KitHeaderAction[] = [
    ...viewActions({ layouts: INBOX_LAYOUTS, current: layout, t, onChoose: setLayout }),
    {
      id: 'select',
      icon: 'list-checks',
      label: t('app.inbox.select'),
      onPress: () => setSelecting(true),
    },
  ]

  /** Mark and delete: one list for the menu and for the swipe. */
  const rowActions = (entry: InboxEntry): readonly DataListMenuItem[] => [
    entry.read === false
      ? {
          id: 'read',
          label: t('app.inbox.markRead'),
          icon: 'mail-open',
          onPress: () => void markByHand([entry], true),
        }
      : {
          id: 'unread',
          label: t('app.inbox.markUnread'),
          icon: 'mail',
          onPress: () => void markByHand([entry], false),
        },
    {
      id: 'delete',
      label: t('app.inbox.delete'),
      icon: 'trash',
      destructive: true,
      onPress: () => void askDelete([entry]),
    },
  ]
  const view = list.view
  const bottomInset = useKitBottomInset()

  return (
    <>
      <SectionRoot title={t('app.sections.history')} actions={actions} scroll={false}>
        {selecting ? (
          <>
            <InboxSelectBar
              count={selected.length}
              onCancel={stopSelecting}
              onAll={() => setSelected(paging.entries.map((e) => e.id))}
            />
            <InboxSelectActions
              disabled={selectedEntries.length === 0}
              anyUnread={selectedEntries.some((e) => e.read !== true)}
              onMark={(read) => void markByHand(selectedEntries, read).then(stopSelecting)}
              onDelete={() =>
                void askDelete(selectedEntries).then((done) => (done ? stopSelecting() : undefined))
              }
            />
          </>
        ) : null}
        <GroupChips
          filters={filters}
          unread={counts.unread}
          looks={looks}
          onPick={(groupId) => setFilters((f) => ({ ...f, groupId }))}
          onRetry={counts.reload}
        />
        <View style={[styles.search, styles.column]}>
          <InboxSearch
            value={searchText}
            onChange={setSearchText}
            filterCount={sheetFilterCount(filters)}
            onFilters={() => setSheet(true)}
          />
        </View>
        <View style={styles.fill}>
          {view === 'loading' || view === 'keep-loading' ? (
            <View style={styles.pad}>
              <BlockSkeleton />
            </View>
          ) : view === 'failed' ? (
            <ErrorState
              fill
              title={t('app.inbox.failedTitle')}
              body={t('app.inbox.failedBody')}
              onRetry={list.reload}
              testID="nc-inbox-failed"
            />
          ) : view === 'empty' ? (
            hasActiveFilter(filters) ? (
              <EmptyState
                fill
                icon="search"
                title={t('app.inbox.noMatchTitle')}
                body={t('app.inbox.noMatchBody')}
                action={{
                  label: t('app.inbox.clearFilters'),
                  onPress: () => {
                    setSearchText('')
                    setFilters(DEFAULT_INBOX_FILTERS)
                  },
                }}
                testID="nc-inbox-no-match"
              />
            ) : (
              <EmptyState
                fill
                icon="bell"
                title={t('app.inbox.emptyTitle')}
                body={t('app.inbox.emptyBody')}
                testID="nc-inbox-empty"
              />
            )
          ) : (
            <FlatList
              data={rows}
              keyExtractor={(r) => (r.kind === 'day' ? `day:${r.day.key}` : r.entry.id)}
              contentContainerStyle={[
                styles.listContent,
                styles.column,
                { paddingBottom: kitScrollBottomPadding(SPACING['3xl'], bottomInset) },
              ]}
              onEndReached={list.loadMore}
              // The pull starts the list again: its skeleton says that it is loading.
              refreshing={false}
              onRefresh={refresh}
              // Pictures load with the cards that mount: about a screen either way, not the default ten.
              initialNumToRender={layout === 'compact' ? 12 : layout === 'timeline' ? 4 : 3}
              windowSize={3}
              // A title that turns from bold to regular may lose a line: what is on screen stays where it is.
              maintainVisibleContentPosition={KEEP_PLACE}
              {...readOnView.listProps}
              renderItem={({ item }) =>
                item.kind === 'day' ? (
                  <Text style={[styles.day, { color: colors.foregroundMuted }]}>
                    {dayLabel(item.day)}
                  </Text>
                ) : (
                  <EntryItem
                    row={item}
                    actions={rowActions(item.entry)}
                    selecting={selecting}
                    view={
                      layout === 'compact'
                        ? { kind: 'compact' }
                        : layout === 'timeline'
                          ? { kind: 'timeline', source: placeOf(item.entry) }
                          : {
                              kind: 'expanded',
                              source: placeOf(item.entry),
                              picked: picked.get(item.entry.id),
                              onPick: (id) =>
                                setPicked((m) => new Map([...m, [item.entry.id, id]])),
                              playing: playing === item.entry.id,
                              onPlay: (on) =>
                                setPlaying((id) =>
                                  on ? item.entry.id : id === item.entry.id ? null : id,
                                ),
                            }
                    }
                    item={{
                      entry: item.entry,
                      time: timeOf(item.entry.at),
                      selecting,
                      selected: selected.includes(item.entry.id),
                      groupLook:
                        item.entry.group === undefined
                          ? null
                          : (looks.get(item.entry.group.id) ?? null),
                      onPress: () => openEntry(item.entry),
                      onLongPress: () => {
                        setSelecting(true)
                        setSelected((s) => (s.includes(item.entry.id) ? s : [...s, item.entry.id]))
                      },
                      onMenu: () => setMenuFor(item.entry),
                    }}
                  />
                )
              }
              ListFooterComponent={
                <ListFooter
                  more={paging.more}
                  hasCursor={paging.nextCursor !== null}
                  onRetry={list.loadMore}
                />
              }
            />
          )}
        </View>
      </SectionRoot>
      <InboxFilterSheet
        visible={sheet}
        filters={filters}
        onChange={setFilters}
        onClose={() => setSheet(false)}
      />
      {menuFor === null ? null : (
        <ActionSheet
          visible
          title={entryName(menuFor, t('app.inbox.noWords'))}
          onClose={() => setMenuFor(null)}
          actions={rowActions(menuFor).map(({ id, label, destructive, onPress }) => ({
            id,
            label,
            onPress,
            ...(destructive === true ? { tone: 'danger' as const } : {}),
          }))}
        />
      )}
      {open === null ? null : (
        <InboxDetailSheet
          target={open}
          source={sourceOf}
          onClose={() => setOpen(null)}
          onDelete={async (entry) => {
            const done = await askDelete([entry])
            if (done) setOpen(null)
          }}
          onUnreadChanged={counts.reload}
          markRead={(entry) => writes.mark([entry], true)}
          isAdmin={isAdmin}
        />
      )}
    </>
  )
}

type EntryView =
  | { readonly kind: 'compact' }
  | { readonly kind: 'timeline'; readonly source: string | null }
  | ({ readonly kind: 'expanded' } & Pick<
      InboxCardProps,
      'source' | 'picked' | 'onPick' | 'playing' | 'onPlay'
    >)

/** One notification in the chosen view, with the swipe where the viewer has it. */
function EntryItem({
  row,
  item,
  view,
  actions,
  selecting,
}: {
  readonly row: Extract<Row, { readonly kind: 'entry' }>
  readonly item: Omit<InboxItemProps, 'actions'>
  readonly view: EntryView
  readonly actions: readonly DataListMenuItem[]
  readonly selecting: boolean
}): React.JSX.Element {
  if (view.kind === 'compact') {
    return (
      <RowSwipe actions={actions} enabled={!selecting}>
        <InboxRow {...item} first={row.first} last={row.last} actions={actions} />
      </RowSwipe>
    )
  }
  if (view.kind === 'timeline') {
    return (
      <InboxMoment
        {...item}
        source={view.source}
        first={row.first}
        last={row.last}
        actions={actions}
      />
    )
  }
  const { kind: _kind, ...media } = view
  return (
    <View style={styles.cardGap}>
      <RowSwipe actions={actions} enabled={!selecting}>
        <InboxCard {...item} {...media} actions={actions} />
      </RowSwipe>
    </View>
  )
}

function GroupChips({
  filters,
  unread,
  looks,
  onPick,
  onRetry,
}: {
  readonly filters: InboxFilters
  readonly unread: ReturnType<typeof useInboxUnread>['unread']
  readonly looks: GroupLooks
  readonly onPick: (groupId: string | null) => void
  readonly onRetry: () => void
}): React.JSX.Element {
  const t = useNcT()
  const count = (id: string | null): string | undefined => {
    const n = groupUnread(unread, id)
    return n === null || n === 0 ? undefined : String(n)
  }
  const groups = unread.kind === 'ready' ? unread.groups : []
  const faceOf = (g: { readonly groupId: string; readonly name: string }): React.ReactNode => {
    const look = looks.get(g.groupId)
    return look === undefined ? null : <GroupAvatar look={look} name={g.name} size={CHIP_FACE} />
  }
  return (
    <View style={styles.column}>
      {/* scroll-inset-ok: a horizontal group-chip strip, not a screen scroller */}
      <ScrollView
        horizontal
        style={styles.rowScroll}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        <FaceChip
          face={null}
          role="tab"
          label={t('app.inbox.all')}
          {...(count(null) === undefined ? {} : { value: count(null) })}
          active={filters.groupId === null}
          onPress={() => onPick(null)}
        />
        {groups.map((g) => (
          <FaceChip
            key={g.groupId}
            face={faceOf(g)}
            role="tab"
            label={g.name}
            {...(count(g.groupId) === undefined ? {} : { value: count(g.groupId) })}
            active={filters.groupId === g.groupId}
            onPress={() => onPick(g.groupId)}
          />
        ))}
      </ScrollView>
      {unread.kind === 'failed' ? (
        <View style={styles.counts}>
          <Muted text={t('app.inbox.countsFailed')} />
          <ActionButton label={t('app.retry')} icon="refresh" onPress={onRetry} />
        </View>
      ) : null}
    </View>
  )
}

function ListFooter({
  more,
  hasCursor,
  onRetry,
}: {
  readonly more: 'idle' | 'loading' | 'failed'
  readonly hasCursor: boolean
  readonly onRetry: () => void
}): React.JSX.Element | null {
  const t = useNcT()
  if (more === 'failed') {
    return (
      <View style={styles.footer}>
        <Muted text={t('app.inbox.loadOlderFailed')} />
        <ActionButton label={t('app.retry')} icon="refresh" onPress={onRetry} />
      </View>
    )
  }
  if (more === 'loading' || hasCursor) {
    return (
      <View style={styles.footer}>
        <Muted text={t('app.inbox.loadingOlder')} />
      </View>
    )
  }
  return null
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  rowScroll: { flexGrow: 0 },
  pad: { padding: SCREEN_GUTTER },
  chips: { paddingHorizontal: SCREEN_GUTTER, paddingVertical: SPACING.md, gap: SPACING.md },
  search: { paddingHorizontal: SCREEN_GUTTER, paddingBottom: SPACING.md },
  counts: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingHorizontal: SCREEN_GUTTER,
    paddingBottom: SPACING.md,
  },
  listContent: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingBottom: SPACING['3xl'],
  },
  /** One centred column in a wide window. */
  column: {
    width: '100%',
    maxWidth: LIST_MAX_WIDTH + 2 * SCREEN_GUTTER,
    alignSelf: 'center',
  },
  day: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.bold,
    paddingTop: SPACING.xl,
    paddingBottom: SPACING.md,
  },
  cardGap: { marginBottom: SPACING.md },
  footer: { alignItems: 'center', gap: SPACING.md, paddingVertical: SPACING.xl },
})
