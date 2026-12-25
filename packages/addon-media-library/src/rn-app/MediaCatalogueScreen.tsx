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
  EmptyState,
  FilterChips,
  SearchField,
  SegmentedTabs,
  useConfirm,
  useKitIsAdmin,
  useKitTheme,
} from '@dominevo/viewer-kit'
import type { Followed } from '@dominevo/types'
import { MediaCatalogueCalendar } from './components/MediaCatalogueCalendar.js'
import { MediaCatalogueFollowed, MediaCatalogueHits } from './components/MediaCatalogueFollowed.js'
import { MediaFollowSheet } from './components/MediaFollowSheet.js'
import { CatalogueList, CatalogueNotice, usePhrases } from './components/MediaCatalogueParts.js'
import { useBottomInset } from './media-bottom-inset.js'
import { CALENDAR_DAYS, followedLine, isForbidden, lacksSomething } from './media-catalogue.js'
import { useMediaFrame } from './media-frame.js'
import { moviePath, seriesPath } from './media-routes.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useCatalogueWrites, useFollowCalendar, useFollowed } from './use-catalogue.js'
import { useDebounced } from './use-debounced.js'
import { useKeptScroll } from './use-kept-scroll.js'
import { useMediaLanguage } from './use-media.js'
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
      {refused ? (
        <EmptyState
          icon="library"
          title={t('media.catalogue.adminOnly')}
          body={t('media.catalogue.adminOnlyBody')}
        />
      ) : (
        <View style={styles.content}>
          <CatalogueList query={first} failedTitle={t('media.catalogue.followedFailed')}>
            {() => null}
          </CatalogueList>
        </View>
      )}
    </View>
  )
}

function Catalogue(): React.JSX.Element {
  const t = useMediaT()
  const language = useMediaLanguage()
  const { colors } = useKitTheme()
  const { framed } = useMediaFrame()
  const nav = useMediaNav()
  const confirm = useConfirm()
  const say = usePhrases()
  const scroll = useKeptScroll()
  const bottomInset = useBottomInset(SPACING['2xl'])
  const [tab, setTab] = useState<CatalogueTab>('titles')
  const [onlyMissing, setOnlyMissing] = useState(false)
  const [text, setText] = useState('')
  const [openedId, setOpenedId] = useState<string | null>(null)
  const settled = useDebounced(text, CATALOGUE_DEBOUNCE_MS).trim()
  const term = text.trim() === '' ? '' : settled
  const followed = useFollowed(true)
  const calendar = useFollowCalendar(true)
  const writes = useCatalogueWrites()
  // not read yet, or not at all: the rows then say nothing of a next episode
  const ahead = calendar.data ?? null
  const opened = followed.data?.find((entry) => entry.id === openedId) ?? null

  const unfollow = async (entry: Followed): Promise<void> => {
    const sure = await confirm({
      title: t('media.catalogue.unfollowTitle', { title: entry.title }),
      message: t('media.catalogue.unfollowMessage'),
      confirmLabel: t('media.catalogue.unfollow'),
      cancelLabel: t('media.common.cancel'),
      destructive: true,
    })
    if (sure) writes.unfollow(entry)
  }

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
    total === 0 || term !== '' ? null : (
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
    calendar.isError && ahead === null && total > 0 && term === '' ? (
      <CatalogueNotice
        testID="media-catalogue-next-unread"
        text={t('media.catalogue.nextUnread')}
        onRetry={() => void calendar.refetch()}
      />
    ) : null
  const titles =
    term === '' ? (
      <MediaCatalogueFollowed
        query={followed}
        calendar={ahead}
        onlyMissing={onlyMissing}
        onShowAll={() => setOnlyMissing(false)}
        writes={writes}
        onOpen={(entry) => setOpenedId(entry.id)}
      />
    ) : (
      <MediaCatalogueHits term={term} followed={followed.data} writes={writes} />
    )
  const card = [styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]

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
            <View style={styles.left}>
              <View style={card}>
                <View style={styles.cardHead}>
                  <CardTitle title={t('media.catalogue.tabTitles')} count={shownCount} />
                  {filter === null ? null : <View style={styles.headFilter}>{filter}</View>}
                  <View style={styles.search}>{search}</View>
                </View>
                {unread}
                {titles}
              </View>
            </View>
            <View style={[card, styles.right]}>
              <CardTitle
                title={t('media.catalogue.tabCalendar')}
                count={t('media.catalogue.daysAhead', { count: CALENDAR_DAYS })}
              />
              <MediaCatalogueCalendar query={calendar} />
            </View>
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
              <MediaCatalogueCalendar query={calendar} />
            )}
          </>
        )}
      </ScrollView>
      <MediaFollowSheet
        entry={opened}
        line={
          opened === null ? '' : say(followedLine(opened, ahead, { now: Date.now(), language }))
        }
        onClose={() => setOpenedId(null)}
        onOpenTitle={({ kind, libraryItemId }) => {
          if (libraryItemId !== null)
            nav.open(kind === 'series' ? seriesPath(libraryItemId) : moviePath(libraryItemId))
        }}
        onFromSeason={writes.follow}
        onUnfollow={(entry) => void unfollow(entry)}
      />
    </View>
  )
}

interface CardTitleProps {
  readonly title: string
  readonly count: string | null
}

function CardTitle({ title, count }: CardTitleProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.cardTitle}>
      <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
        {title}
      </Text>
      {count === null ? null : (
        <Text style={[styles.count, { color: colors.foregroundMuted }]}>{count}</Text>
      )}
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
  left: { flex: 1.3, gap: SPACING['2xl'] },
  right: { flex: 1 },
  card: { borderWidth: 1, borderRadius: RADIUS.xl, padding: SPACING.xl, gap: SPACING.sm },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xl },
  cardTitle: {
    flexGrow: 1,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: SPACING.md,
  },
  // the heading and the chip keep their words on one line: the field is what gives way
  search: { width: 300, flexShrink: 1 },
  headFilter: { flexGrow: 0, flexShrink: 0 },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  count: { fontSize: TYPOGRAPHY.size.sm },
})
