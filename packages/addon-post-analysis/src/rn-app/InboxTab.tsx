/**
 * InboxTab — the History section: the PERSON's own notifications (planning#1426), read through
 * `notificationOwnHistory`. The group chips, the search and the quick chips sit under the tabs and every one of
 * them (with the Filters sheet) is applied by the hub; the list pages by cursor, grouped by day. Marking and
 * deleting are optimistic with rollback, and an entry that was shown on screen is marked read (`use-read-on-view`):
 * it stays in its place, the Unread filter included, until the next reload or filter change. No camera filter, no
 * rule filter, no tags, no sort by priority.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { FlatList, ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  EmptyState,
  SearchField,
  useConfirm,
  useKitTheme,
  type KitHeaderAction,
} from '@dominevo/viewer-kit'
import {
  ActionSheet,
  ErrorState,
  FilterChip,
  kitScrollBottomPadding,
  useKitBottomInset,
} from './kit24.js'
import { InboxCard } from './InboxCard.js'
import { InboxDetailSheet } from './InboxDetail.js'
import { InboxFilterSheet } from './InboxFilterSheet.js'
import { InboxSelectActions, InboxSelectBar } from './InboxSelectBar.js'
import { useInboxList, useInboxUnread, useInboxWrites } from './inbox-api.js'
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
import { ActionButton, BlockSkeleton, Muted, NcRefreshContext, SectionRoot } from './NcUi.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'
import { useGroupLooks } from './group-looks.js'
import { entryName } from './inbox-detail-model.js'
import { useInboxLayout } from './inbox-layout.js'
import { useReadOnView } from './use-read-on-view.js'

const SEARCH_DEBOUNCE_MS = 350

type Row =
  | { readonly kind: 'day'; readonly day: InboxDay }
  | { readonly kind: 'entry'; readonly entry: InboxEntry }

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
  const expanded = layout === 'expanded'
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<readonly string[]>([])
  const [sheet, setSheet] = useState(false)
  const [menuFor, setMenuFor] = useState<InboxEntry | null>(null)
  const [open, setOpen] = useState<
    { readonly entry: InboxEntry } | { readonly ref: string } | null
  >(initialRef === null ? null : { ref: initialRef })

  const list = useInboxList(filters)
  const { paging, setPaging } = list
  const counts = useInboxUnread()
  const writes = useInboxWrites(
    paging,
    setPaging,
    counts.set,
    filters.order,
    inboxQueryKey(filters),
  )

  const groupIds = useMemo(
    () => paging.entries.flatMap((e) => (e.group === undefined ? [] : [e.group.id])),
    [paging.entries],
  )
  const looks = useGroupLooks(groupIds)

  const readOnView = useReadOnView<Row>({
    entries: paging.entries,
    idsOf: rowIds,
    send: writes.markSeen,
    listKey: inboxQueryKey(filters),
    canGrow: paging.nextCursor !== null,
    selecting,
    covered: open !== null || menuFor !== null || sheet,
  })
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
  const sourceOf = useCallback(
    (e: InboxEntry): string =>
      (e.deviceId === undefined ? undefined : cameraNames.get(e.deviceId)) ??
      e.ruleName ??
      t('app.inbox.detail.unknownSource'),
    [cameraNames, t],
  )
  const timeOf = useCallback(
    (at: number): string =>
      new Date(at).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' }),
    [language],
  )

  const rows = useMemo<readonly Row[]>(
    () =>
      groupByDay(paging.entries, Date.now()).flatMap((day): Row[] => [
        { kind: 'day', day },
        ...day.entries.map((entry): Row => ({ kind: 'entry', entry })),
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
    {
      id: 'compact',
      icon: expanded ? 'rows-3' : 'list',
      label: expanded ? t('app.inbox.compactOn') : t('app.inbox.compactOff'),
      onPress: () => setLayout(expanded ? 'compact' : 'expanded'),
    },
    {
      id: 'select',
      icon: 'list-checks',
      label: t('app.inbox.select'),
      onPress: () => setSelecting(true),
    },
  ]

  const unreadCount = groupUnread(counts.unread, filters.groupId)
  const view = list.view
  const bottomInset = useKitBottomInset()

  return (
    <NcRefreshContext.Provider value={refresh}>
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
          onPick={(groupId) => setFilters((f) => ({ ...f, groupId }))}
          onRetry={counts.reload}
        />
        <View style={styles.search}>
          <SearchField
            value={searchText}
            onChange={setSearchText}
            placeholder={t('app.inbox.search')}
            testID="nc-inbox-search"
          />
        </View>
        {/* scroll-inset-ok: a horizontal chip strip, not a screen scroller */}
        <ScrollView
          horizontal
          style={styles.rowScroll}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.quick}
        >
          <FilterChip
            icon="sliders-horizontal"
            label={t('app.inbox.filters')}
            active={sheetFilterCount(filters) > 0}
            {...(sheetFilterCount(filters) > 0 ? { count: sheetFilterCount(filters) } : {})}
            onPress={() => setSheet(true)}
          />
          <FilterChip
            label={
              unreadCount === null || unreadCount === 0
                ? t('app.inbox.unread')
                : t('app.inbox.unreadCount', { count: unreadCount })
            }
            active={filters.unread}
            onPress={() => setFilters((f) => ({ ...f, unread: !f.unread }))}
          />
          <FilterChip
            label={t('app.inbox.withMedia')}
            active={filters.withMedia}
            onPress={() => setFilters((f) => ({ ...f, withMedia: !f.withMedia }))}
          />
          <FilterChip
            label={t('app.inbox.critical')}
            active={filters.critical}
            onPress={() => setFilters((f) => ({ ...f, critical: !f.critical }))}
          />
        </ScrollView>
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
                { paddingBottom: kitScrollBottomPadding(SPACING['3xl'], bottomInset) },
              ]}
              onEndReached={list.loadMore}
              // A title that turns from bold to regular may lose a line: what is on screen stays where it is.
              maintainVisibleContentPosition={KEEP_PLACE}
              {...readOnView.listProps}
              renderItem={({ item }) =>
                item.kind === 'day' ? (
                  <Text style={[styles.day, { color: colors.foregroundMuted }]}>
                    {dayLabel(item.day)}
                  </Text>
                ) : (
                  <View style={styles.cardGap}>
                    <InboxCard
                      entry={item.entry}
                      expanded={expanded}
                      source={sourceOf(item.entry)}
                      time={timeOf(item.entry.at)}
                      selecting={selecting}
                      selected={selected.includes(item.entry.id)}
                      groupLook={
                        item.entry.group === undefined
                          ? null
                          : (looks.get(item.entry.group.id) ?? null)
                      }
                      onPress={() => openEntry(item.entry)}
                      onLongPress={() => {
                        setSelecting(true)
                        setSelected((s) => (s.includes(item.entry.id) ? s : [...s, item.entry.id]))
                      }}
                      onMenu={() => setMenuFor(item.entry)}
                    />
                  </View>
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
          actions={[
            menuFor.read === false
              ? {
                  id: 'read',
                  label: t('app.inbox.markRead'),
                  onPress: () => void markByHand([menuFor], true),
                }
              : {
                  id: 'unread',
                  label: t('app.inbox.markUnread'),
                  onPress: () => void markByHand([menuFor], false),
                },
            {
              id: 'delete',
              label: t('app.inbox.delete'),
              tone: 'danger',
              onPress: () => void askDelete([menuFor]),
            },
          ]}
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
    </NcRefreshContext.Provider>
  )
}

function GroupChips({
  filters,
  unread,
  onPick,
  onRetry,
}: {
  readonly filters: InboxFilters
  readonly unread: ReturnType<typeof useInboxUnread>['unread']
  readonly onPick: (groupId: string | null) => void
  readonly onRetry: () => void
}): React.JSX.Element {
  const t = useNcT()
  const count = (id: string | null): string | undefined => {
    const n = groupUnread(unread, id)
    return n === null || n === 0 ? undefined : String(n)
  }
  const groups = unread.kind === 'ready' ? unread.groups : []
  return (
    <View>
      {/* scroll-inset-ok: a horizontal group-chip strip, not a screen scroller */}
      <ScrollView
        horizontal
        style={styles.rowScroll}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        <FilterChip
          role="tab"
          label={t('app.inbox.all')}
          {...(count(null) === undefined ? {} : { value: count(null) })}
          active={filters.groupId === null}
          onPress={() => onPick(null)}
        />
        {groups.map((g) => (
          <FilterChip
            key={g.groupId}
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
  quick: { paddingHorizontal: SCREEN_GUTTER, paddingBottom: SPACING.md, gap: SPACING.md },
  search: { paddingHorizontal: SCREEN_GUTTER, paddingBottom: SPACING.md },
  counts: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingHorizontal: SCREEN_GUTTER,
    paddingBottom: SPACING.md,
  },
  listContent: { paddingHorizontal: SCREEN_GUTTER, paddingBottom: SPACING['3xl'] },
  day: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.bold,
    paddingTop: SPACING.xl,
    paddingBottom: SPACING.md,
  },
  cardGap: { marginBottom: SPACING.md },
  footer: { alignItems: 'center', gap: SPACING.md, paddingVertical: SPACING.xl },
})
