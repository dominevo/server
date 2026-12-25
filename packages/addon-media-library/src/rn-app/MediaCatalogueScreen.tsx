/**
 * MediaCatalogueScreen — the Catalogue: the titles the household follows, each with how much of it is
 * out and not in the library, and what comes out next. On a phone two tabs, on a computer both at once.
 *
 * Following keeps track of a title and nothing else: no word here promises a file. The follow list is
 * an administrator's. The kit says "administrator" only once the hub confirmed it, and "no" also while it
 * does not know, so the refusal is the hub's own: until then the first list is read, and only a person
 * the hub refuses is told whom to ask.
 */
import React, { useState } from 'react'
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
import { MediaCatalogueFollowed, MediaCatalogueHits } from './components/MediaCatalogueFollowed.js'
import { CatalogueCard, CatalogueStack } from './components/MediaCatalogueFrame.js'
import {
  CatalogueAdminOnly,
  CatalogueListSkeleton,
  CatalogueNotice,
} from './components/MediaCatalogueParts.js'
import { MediaSkeleton } from './components/MediaSkeleton.js'
import { MediaErrorState } from './MediaErrorState.js'
import { useBottomInset } from './media-bottom-inset.js'
import { CALENDAR_DAYS, isForbidden, lacksSomething } from './media-catalogue.js'
import { useMediaFrame } from './media-frame.js'
import { followedPath } from './media-routes.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useCatalogueWrites, useFollowCalendar, useFollowed } from './use-catalogue.js'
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
  const total = followed.data?.length ?? 0
  const lacking = followed.data?.filter((entry) => lacksSomething(entry, Date.now())).length ?? 0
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
    total === 0
      ? null
      : onlyMissing
        ? t('media.catalogue.shownOf', { shown: lacking, count: total })
        : t('media.catalogue.titles', { count: total })
  const unread =
    calendar.isError && ahead === null && total > 0 && query === '' ? (
      <CatalogueNotice
        testID="media-catalogue-next-unread"
        text={t('media.catalogue.nextUnread')}
        onRetry={() => void calendar.refetch()}
      />
    ) : null
  const titles = (
    <>
      <MediaCatalogueFollowed
        query={followed}
        calendar={ahead}
        onlyMissing={onlyMissing}
        onShowAll={() => setOnlyMissing(false)}
        search={query}
        writes={writes}
        onOpen={openTitle}
      />
      {query === '' ? null : (
        <MediaCatalogueHits term={term} followed={followed.data} writes={writes} />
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
