/**
 * MediaCatalogueScreen — the Catalogue: the titles the household follows, each with how much of it is
 * out and not in the library, and what comes out next. On a phone two tabs, on a computer both at once.
 *
 * Following keeps track of a title and nothing else: no word here promises a file. The follow list is
 * an administrator's. The kit says "administrator" only once the hub confirmed it, and "no" also while it
 * does not know, so the refusal is the hub's own: until then the first list is read, and only a person
 * the hub refuses is told whom to ask.
 */
import React, { useMemo, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  FilterChips,
  SearchField,
  SegmentedTabs,
  useKitIsAdmin,
  useKitTheme,
} from '@dominevo/viewer-kit'
import type { Followed } from '@dominevo/types'
import { CALENDAR_SHAPE, MediaCatalogueCalendar } from './components/MediaCatalogueCalendar.js'
import {
  MediaCatalogueFollowed,
  MediaCatalogueHits,
  useEntriesCount,
} from './components/MediaCatalogueFollowed.js'
import { CatalogueCard, CatalogueStack } from './components/MediaCatalogueFrame.js'
import {
  CatalogueAdminOnly,
  CatalogueListSkeleton,
  CatalogueNotice,
  type ListQuery,
} from './components/MediaCatalogueParts.js'
import { MediaSkeleton } from './components/MediaSkeleton.js'
import { MediaErrorState } from './MediaErrorState.js'
import { useBottomInset } from './media-bottom-inset.js'
import { CALENDAR_DAYS, isForbidden } from './media-catalogue.js'
import { catalogueEntries, entryLacks, type CatalogueEntry } from './media-collections.js'
import { useMediaFrame } from './media-frame.js'
import { followedPath } from './media-routes.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useCatalogueWrites, useFollowCalendar, useFollowed } from './use-catalogue.js'
import { useCollections, useCollectionWrites } from './use-collections.js'
import { useDebounced } from './use-debounced.js'
import { useKeptScroll } from './use-kept-scroll.js'
import { useMediaNav } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

/** Each search costs the online database a request for each kind of title: the text must be still first. */
export const CATALOGUE_DEBOUNCE_MS = 400
const SEARCH_MAX = 100

type CatalogueTab = 'titles' | 'calendar'

const ONLY_MISSING = 'missing'

export function MediaCatalogueScreen(): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const confirmed = useKitIsAdmin()
  const first = useFollowed(true)
  const refused = isForbidden(first.error)
  if (!refused && (confirmed || first.data !== undefined)) return <Catalogue />
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      {first.isError && !refused ? (
        <MediaErrorState
          title={t('media.catalogue.followedFailed')}
          onRetry={() => void first.refetch()}
        />
      ) : refused ? (
        <CatalogueAdminOnly />
      ) : (
        <CatalogueShadows />
      )}
    </View>
  )
}

function Catalogue(): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const { framed } = useMediaFrame()
  const nav = useMediaNav()
  const scroll = useKeptScroll()
  const bottomInset = useBottomInset(SPACING['2xl'])
  const [tab, setTab] = useState<CatalogueTab>('titles')
  const [onlyMissing, setOnlyMissing] = useState(false)
  const [text, setText] = useState('')
  const settled = useDebounced(text, CATALOGUE_DEBOUNCE_MS).trim()
  const query = text.trim()
  const term = query === '' ? '' : settled
  const [calendarText, setCalendarText] = useState('')
  const followed = useFollowed(true)
  const calendar = useFollowCalendar(true)
  const writes = useCatalogueWrites()
  const collections = useCollections(true)
  const { pending: pendingCollections } = useCollectionWrites()
  const countOf = useEntriesCount()
  const entries = useMemo((): readonly CatalogueEntry[] | undefined => {
    // their films would stand in the list one moment and be gone the next
    if (followed.data === undefined || collections.isPending) return undefined
    return catalogueEntries(followed.data, collections.data ?? [])
  }, [followed.data, collections.isPending, collections.data])
  const rows: ListQuery<CatalogueEntry> = {
    data: entries,
    isError: followed.isError,
    refetch: () => followed.refetch(),
  }
  // not read yet, or not at all: the rows then say nothing of a next episode
  const ahead = calendar.data ?? null

  const openTitle = ({ kind, tmdbId }: Followed): void => nav.open(followedPath(kind, tmdbId))
  const search = (
    <SearchField
      value={text}
      onChange={(next) => setText(next.slice(0, SEARCH_MAX))}
      placeholder={t('media.catalogue.searchPlaceholder')}
      testID="media-catalogue-search"
    />
  )
  const total = entries?.length ?? 0
  const lacking = entries?.filter((entry) => entryLacks(entry, Date.now())).length ?? 0
  const hasCollections = entries?.some(({ kind }) => kind === 'collection') === true
  const filter =
    total === 0 || query !== '' ? null : (
      <FilterChips
        mode="single"
        testID="media-catalogue-filter"
        options={[{ id: ONLY_MISSING, label: `${t('media.catalogue.onlyMissing')} ${lacking}` }]}
        selected={onlyMissing ? [ONLY_MISSING] : []}
        onChange={(selected) => setOnlyMissing(selected.includes(ONLY_MISSING))}
      />
    )
  const shownCount =
    total > 0 && onlyMissing
      ? t(hasCollections ? 'media.collection.shownOf' : 'media.catalogue.shownOf', {
          shown: lacking,
          count: total,
        })
      : countOf(entries ?? [])
  const unread =
    calendar.isError && ahead === null && total > 0 && query === '' ? (
      <CatalogueNotice
        testID="media-catalogue-next-unread"
        text={t('media.catalogue.nextUnread')}
        onRetry={() => void calendar.refetch()}
      />
    ) : null
  const collectionsUnread =
    collections.isError && collections.data === undefined && total > 0 ? (
      <CatalogueNotice
        testID="media-catalogue-collections-unread"
        text={t('media.collection.listUnread')}
        onRetry={() => void collections.refetch()}
      />
    ) : null
  const titles = (
    <>
      {collectionsUnread}
      <MediaCatalogueFollowed
        query={rows}
        calendar={ahead}
        onlyMissing={onlyMissing}
        onShowAll={() => setOnlyMissing(false)}
        search={query}
        writes={writes}
        pendingCollections={pendingCollections}
      />
      {query === '' ? null : (
        <MediaCatalogueHits
          term={term}
          followed={followed.data}
          entries={entries}
          writes={writes}
        />
      )}
    </>
  )
  // nothing to look into while the calendar could not be read
  const calendarSearch =
    calendar.isError && ahead === null ? null : (
      <SearchField
        value={calendarText}
        onChange={(next) => setCalendarText(next.slice(0, SEARCH_MAX))}
        placeholder={t('media.catalogue.calendarSearch')}
        testID="media-calendar-search"
      />
    )
  const releases = (
    <MediaCatalogueCalendar
      query={calendar}
      followed={followed}
      onOpen={openTitle}
      search={calendarText.trim()}
      onClearSearch={() => setCalendarText('')}
    />
  )
  const daysAhead = t('media.catalogue.daysAhead', { count: CALENDAR_DAYS })

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      {/* scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area) */}
      <ScrollView
        ref={scroll.ref}
        onScroll={scroll.onScroll}
        scrollEventThrottle={64}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          framed ? styles.columns : styles.content,
          { paddingBottom: bottomInset },
        ]}
      >
        {framed ? (
          <>
            <CatalogueStack>
              <CatalogueCard
                title={t('media.catalogue.tabTitles')}
                count={shownCount}
                end={
                  <>
                    {filter === null ? null : <View style={styles.headFilter}>{filter}</View>}
                    <View style={styles.search}>{search}</View>
                  </>
                }
              >
                {unread}
                {titles}
              </CatalogueCard>
            </CatalogueStack>
            <CatalogueCard
              column
              title={t('media.catalogue.tabCalendar')}
              count={daysAhead}
              end={
                calendarSearch === null ? undefined : (
                  <View style={styles.calendarSearch}>{calendarSearch}</View>
                )
              }
            >
              {releases}
            </CatalogueCard>
          </>
        ) : (
          <>
            <SegmentedTabs<CatalogueTab>
              options={[
                {
                  id: 'titles',
                  label: t('media.catalogue.tabTitles'),
                  count: total === 0 ? null : total,
                },
                { id: 'calendar', label: t('media.catalogue.tabCalendar') },
              ]}
              value={tab}
              onChange={setTab}
              testID="media-catalogue-tabs"
            />
            {tab === 'titles' ? (
              <View>
                <View style={styles.phoneSearch}>{search}</View>
                {filter === null ? null : (
                  <View style={styles.filter}>
                    {filter}
                    <Text style={[styles.count, { color: colors.foregroundMuted }]}>
                      {shownCount}
                    </Text>
                  </View>
                )}
                {unread}
                {titles}
              </View>
            ) : (
              <View>
                {calendarSearch === null ? null : (
                  <View style={styles.phoneSearch}>{calendarSearch}</View>
                )}
                {releases}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  )
}

/**
 * The page before it is known whether this person may see it: laid out as the Catalogue, with nothing
 * to press and nothing asked of the hub, so the page that follows takes its place without a jump.
 */
function CatalogueShadows(): React.JSX.Element {
  const t = useMediaT()
  const { framed } = useMediaFrame()
  if (!framed)
    return (
      <View style={[styles.content, styles.shadows]}>
        <MediaSkeleton style={styles.tabsShadow} />
        <View style={styles.phoneSearch}>
          <MediaSkeleton style={styles.searchShadow} />
        </View>
        <CatalogueListSkeleton poster />
      </View>
    )
  return (
    <View style={[styles.columns, styles.shadows]}>
      <CatalogueStack>
        <CatalogueCard
          title={t('media.catalogue.tabTitles')}
          count={null}
          end={<MediaSkeleton style={[styles.search, styles.searchShadow]} />}
        >
          <CatalogueListSkeleton poster />
        </CatalogueCard>
      </CatalogueStack>
      <CatalogueCard
        column
        title={t('media.catalogue.tabCalendar')}
        count={t('media.catalogue.daysAhead', { count: CALENDAR_DAYS })}
      >
        <CatalogueListSkeleton {...CALENDAR_SHAPE} />
      </CatalogueCard>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.md },
  phoneSearch: { paddingTop: SPACING.lg, paddingBottom: SPACING.md },
  filter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  columns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING['2xl'],
    paddingHorizontal: SPACING['2xl'],
    paddingTop: SPACING.md,
  },
  // the heading and the chip keep their words on one line: the field is what gives way
  search: { width: 300, flexShrink: 1 },
  calendarSearch: { width: 240, flexShrink: 1 },
  headFilter: { flexGrow: 0, flexShrink: 0 },
  count: { fontSize: TYPOGRAPHY.size.sm },
  shadows: { flex: 1, overflow: 'hidden' },
  tabsShadow: { height: 40 },
  searchShadow: { height: 44 },
})
