/**
 * MediaBrowseScreen — the Series, Movies and Videos sections, and the titles of one person: a
 * poster grid the hub filters, counts, sorts and pages. A phone has the filters as pills and
 * sheets and the letters down its edge; a wide window has them as a column with counts.
 *
 * Four states are never confused: not answered yet, failed, a section with nothing in it, and a
 * section whose filters leave nothing. A hub without the browse method lists the section as it
 * always did, without the controls.
 */
import React, { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  EmptyState,
  FilterChips,
  Icon,
  KIT_WIDE_BREAKPOINT,
  haptics,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { ageLabel, hiddenLine, isAgeStep, isUnreadableLimit } from './media-age.js'
import { useMediaFrame } from './media-frame.js'
import {
  FILTER_COLUMN_WIDTH,
  MediaFilterColumn,
  MediaFilterColumnSkeleton,
} from './components/MediaFilterColumn.js'
import { MediaFilterSheet } from './components/MediaFilterSheet.js'
import { LETTER_RAIL_WIDTH, MediaLetterRail } from './components/MediaLetterRail.js'
import { MediaSkeleton, MediaSkeletonText, skeletonKeys } from './components/MediaSkeleton.js'
import { MediaSortSheet } from './components/MediaSortSheet.js'
import { useBottomInset } from './media-bottom-inset.js'
import {
  WATCH_STATES,
  decadeLabel,
  mergedItems,
  serializeChoice,
  toggled,
  withoutFilters,
  type BrowseChoice,
  type BrowseScope,
  type BrowseStart,
  type BrowsePage,
  type MediaBrowseSection,
  type MediaWatchState,
} from './media-browse.js'
import {
  STATE_ID,
  STATE_KEY,
  activeFilters,
  countLine,
  fromLetterLine,
  keepFilters,
  showLine,
  sortLine,
} from './media-browse-labels.js'
import { GRID_MIN_TILE_WIDE } from './media-grid.js'
import type { MediaPerson } from './media-model.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaPosterGrid, MediaPosterGridSkeleton } from './MediaPosterGrid.js'
import { useMyAge } from './use-age-limits.js'
import { useBrowseChoice, useBrowsePages } from './use-media-browse.js'
import { useMediaT } from './use-media-t.js'

export interface MediaBrowseScreenProps {
  readonly section: MediaBrowseSection
  /** With the `titles` section: whose titles. */
  readonly personId?: number
  /** The order and filters to open on (the list behind a shelf), instead of the section's own. */
  readonly preset?: BrowseChoice
  /** With `preset`: the shelf the list is behind. */
  readonly scope?: BrowseScope
  /** Told who the list is about, once the hub named them. */
  readonly onPerson?: (person: MediaPerson) => void
}

const EMPTY_KEY: Readonly<Record<MediaBrowseSection, string>> = {
  series: 'media.browse.noSeries',
  movies: 'media.browse.noMovies',
  videos: 'media.browse.noVideos',
  titles: 'media.browse.noTitles',
}

const GENRE_PILL = 'genre'
const YEAR_PILL = 'year'
const AGE_PILL = 'age'
const LETTER_PILL = 'letter'
type OpenSheet = 'genre' | 'year' | 'age' | 'sort' | null

const SORT_ICON = 16
/** What the letters take from the rows beside them. */
const LETTER_RAIL_INSET = LETTER_RAIL_WIDTH - SPACING.md

function isStatePill(id: string): id is `state:${MediaWatchState}` {
  return WATCH_STATES.some((state) => id === `${STATE_ID}${state}`)
}

export function MediaBrowseScreen({
  section,
  personId,
  preset,
  scope,
  onPerson,
}: MediaBrowseScreenProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const { contentWidth: width } = useMediaFrame()
  const bottomInset = useBottomInset(SPACING['2xl'])
  const wide = width >= KIT_WIDE_BREAKPOINT
  // The titles of one person and the list behind a shelf are not the section: what is chosen there
  // lasts as long as the screen, and leaves the section's own choice as it was.
  const { choice, ready, setChoice } = useBrowseChoice(
    section,
    personId === undefined && preset === undefined,
    preset,
  )
  const [picked, setFrom] = useState<BrowseStart | null>(null)
  // The letters are a phone's: a wide window has no rail, and no letter to be stuck behind.
  const from = wide ? null : picked
  const { mine } = useMyAge()
  const [sheet, setSheet] = useState<OpenSheet>(null)
  const pages = useBrowsePages({
    section,
    choice,
    personId: personId ?? null,
    ...(scope !== undefined ? { scope } : {}),
    from: from?.cursor ?? null,
    enabled: ready,
  })
  const first: BrowsePage | undefined = pages.data?.pages[0]
  const person = first?.person ?? null
  useEffect(() => {
    if (person !== null) onPerson?.(person)
    // `onPerson` is the caller's closure; the person is what changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [person?.id, person?.name])

  /** A new choice is a new list: it starts at its top, not at the letter the old one was on. */
  const change = (next: BrowseChoice): void => {
    setFrom(null)
    setChoice(next)
  }

  // A stored value the section no longer holds (a genre kept under another language, a decade
  // whose titles left) would hide every title unseen: the hub leaves it out, and it is dropped.
  const known = first !== undefined && !first.legacy ? first.facets : null
  useEffect(() => {
    if (known === null || pages.isPlaceholderData) return
    const genres = choice.genres.filter((genre) => known.genres.some((e) => e.value === genre))
    const decades = choice.decades.filter((decade) => known.decades.some((e) => e.value === decade))
    const ages = choice.ages.filter((age) => known.ages.some((e) => e.value === age))
    if (
      genres.length !== choice.genres.length ||
      decades.length !== choice.decades.length ||
      ages.length !== choice.ages.length
    ) {
      change({ ...choice, genres, decades, ages })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known])

  if (first === undefined) {
    if (pages.isError) {
      return (
        <MediaErrorState
          title={t(
            isUnreadableLimit(pages.error) ? 'media.age.mineUnreadable' : 'media.browse.loadFailed',
          )}
          onRetry={() => void pages.refetch()}
        />
      )
    }
    return (
      <BrowseSkeleton
        wide={wide}
        width={width}
        rightInset={choice.sort.by === 'title' ? LETTER_RAIL_INSET : 0}
      />
    )
  }
  if (first.sectionTotal === 0) {
    // Under an age limit, or while it is not known, an empty list says nothing of the library.
    if (mine.kind === 'none')
      return <EmptyState icon="clapperboard" title={t(EMPTY_KEY[section])} />
    const hidden = hiddenLine(t, mine)
    return (
      <EmptyState
        icon="clapperboard"
        title={t('media.age.nothingShown')}
        {...(hidden === null ? {} : { body: hidden })}
      />
    )
  }
  const items = mergedItems(pages.data?.pages ?? [])
  const more = (): void => {
    if (pages.hasNextPage && !pages.isFetchingNextPage && !pages.isFetchNextPageError) {
      void pages.fetchNextPage()
    }
  }
  const footer = pages.isFetchNextPageError ? (
    <View style={styles.moreFailed} testID="media-browse-more-failed">
      <MediaErrorState
        title={t('media.browse.moreFailed')}
        onRetry={() => void pages.fetchNextPage()}
      />
    </View>
  ) : pages.isFetchingNextPage ? (
    <View style={styles.moreLoading}>
      <MediaSkeleton style={styles.moreSkeleton} />
    </View>
  ) : undefined
  // The list this is: another order, filter or starting letter is another list, shown from its top.
  const listKey = `${serializeChoice(choice)}|${from?.cursor ?? ''}`
  if (first.legacy) {
    return <MediaPosterGrid items={items} bottomInset={SPACING['2xl']} testID="media-browse-list" />
  }

  const { facets } = first
  const filters = activeFilters(t, choice)
  const sortButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('media.browse.sort.open', { order: sortLine(t, choice.sort) })}
      testID="media-browse-sort"
      style={styles.sort}
      onPress={() => {
        haptics.tap()
        setSheet('sort')
      }}
    >
      <Icon name="arrow-up-down" size={SORT_ICON} color={colors.foregroundMuted} />
      <Text style={[styles.sortText, { color: colors.foreground }]} numberOfLines={1}>
        {sortLine(t, choice.sort)}
      </Text>
    </Pressable>
  )
  const summary = (
    <Text
      style={[styles.count, { color: colors.foregroundMuted }]}
      testID="media-browse-count"
      numberOfLines={1}
    >
      {countLine(t, section, first.total, first.sectionTotal)}
    </Text>
  )
  const noMatch =
    first.total === 0 ? (
      <EmptyState
        icon="search"
        title={t('media.browse.noMatch')}
        action={{
          label: t('media.browse.filter.resetAll'),
          onPress: () => change(withoutFilters(choice)),
        }}
      />
    ) : null
  const sortSheet = (
    <MediaSortSheet
      visible={sheet === 'sort'}
      sort={choice.sort}
      onChange={(sort) => change({ ...choice, sort })}
      onClose={() => setSheet(null)}
    />
  )

  if (wide) {
    return (
      <View style={styles.wide}>
        <MediaFilterColumn
          facets={facets}
          choice={choice}
          onChange={change}
          bottomInset={bottomInset}
        />
        <View style={styles.main}>
          <View style={styles.bar}>
            {summary}
            <View style={styles.active}>
              {filters.length > 0 ? (
                <FilterChips
                  testID="media-browse-active"
                  options={filters.map((filter) => ({
                    id: filter.id,
                    label: `${filter.label}  ×`,
                  }))}
                  selected={filters.map((filter) => filter.id)}
                  onChange={(keep) => change(keepFilters(choice, keep))}
                />
              ) : null}
            </View>
            {sortButton}
          </View>
          {noMatch ?? (
            <MediaPosterGrid
              items={items}
              bottomInset={SPACING['2xl']}
              width={width - FILTER_COLUMN_WIDTH}
              minTile={GRID_MIN_TILE_WIDE}
              onEndReached={more}
              footer={footer}
              listKey={listKey}
              testID="media-browse-list"
            />
          )}
        </View>
        {sortSheet}
      </View>
    )
  }

  const pills = [
    // A list started at a letter hides the titles before it: the chip says so, and takes it back.
    ...(from !== null ? [{ id: LETTER_PILL, label: `${fromLetterLine(t, from.letter)}  ×` }] : []),
    ...facets.states.map((entry) => ({
      id: `${STATE_ID}${entry.value}`,
      label: t(STATE_KEY[entry.value]),
    })),
    ...(facets.genres.length > 0
      ? [
          {
            id: GENRE_PILL,
            label:
              choice.genres.length > 0
                ? `${t('media.browse.filter.genre')} · ${choice.genres.length}`
                : t('media.browse.filter.genre'),
          },
        ]
      : []),
    ...(facets.decades.length > 0
      ? [
          {
            id: YEAR_PILL,
            label:
              choice.decades.length > 0
                ? `${t('media.browse.filter.year')} · ${choice.decades.length}`
                : t('media.browse.filter.year'),
          },
        ]
      : []),
    ...(facets.ages.length > 0
      ? [
          {
            id: AGE_PILL,
            label:
              choice.ages.length > 0
                ? `${t('media.browse.filter.age')} · ${choice.ages.length}`
                : t('media.browse.filter.age'),
          },
        ]
      : []),
  ]
  const pillsOn = [
    ...(from !== null ? [LETTER_PILL] : []),
    ...choice.states.map((state) => `${STATE_ID}${state}`),
    ...(choice.genres.length > 0 ? [GENRE_PILL] : []),
    ...(choice.decades.length > 0 ? [YEAR_PILL] : []),
    ...(choice.ages.length > 0 ? [AGE_PILL] : []),
  ]
  const pressPill = (next: readonly string[]): void => {
    const pressed =
      next.find((id) => !pillsOn.includes(id)) ?? pillsOn.find((id) => !next.includes(id))
    if (pressed === undefined) return
    if (pressed === LETTER_PILL) {
      setFrom(null)
      return
    }
    if (pressed === GENRE_PILL || pressed === YEAR_PILL || pressed === AGE_PILL) {
      setSheet(pressed)
      return
    }
    if (!isStatePill(pressed)) return
    const state = WATCH_STATES.find((entry) => pressed === `${STATE_ID}${entry}`)
    if (state !== undefined) change({ ...choice, states: toggled(choice.states, state) })
  }
  const showRail = first.letters.length > 1
  return (
    <View style={styles.page}>
      <View style={styles.pills}>
        <FilterChips
          testID="media-browse-pills"
          options={pills}
          selected={pillsOn}
          onChange={pressPill}
        />
      </View>
      <View style={styles.bar}>
        {summary}
        <View style={styles.active} />
        {sortButton}
      </View>
      <View style={styles.list}>
        {noMatch ?? (
          <>
            <MediaPosterGrid
              items={items}
              bottomInset={SPACING['2xl']}
              rightInset={showRail ? LETTER_RAIL_INSET : 0}
              onEndReached={more}
              footer={footer}
              listKey={listKey}
              testID="media-browse-list"
            />
            {showRail ? (
              <MediaLetterRail
                letters={first.letters}
                active={from?.cursor ?? null}
                onPick={(letter) => setFrom({ letter: letter.letter, cursor: letter.cursor })}
              />
            ) : null}
          </>
        )}
      </View>
      <MediaFilterSheet
        testID="media-genre-sheet"
        visible={sheet === 'genre'}
        title={t('media.browse.filter.genre')}
        hint={t('media.browse.filter.genreHint')}
        options={facets.genres.map((entry) => ({
          id: entry.value,
          label: entry.value,
          count: entry.count,
        }))}
        selected={choice.genres}
        onChange={(genres) => change({ ...choice, genres })}
        showLabel={showLine(t, section, first.total)}
        onClose={() => setSheet(null)}
      />
      <MediaFilterSheet
        testID="media-year-sheet"
        visible={sheet === 'year'}
        title={t('media.browse.filter.year')}
        options={facets.decades.map((entry) => ({
          id: String(entry.value),
          label: decadeLabel(entry.value),
          count: entry.count,
        }))}
        selected={choice.decades.map(String)}
        onChange={(decades) => change({ ...choice, decades: decades.map(Number) })}
        showLabel={showLine(t, section, first.total)}
        onClose={() => setSheet(null)}
      />
      <MediaFilterSheet
        testID="media-age-filter"
        visible={sheet === 'age'}
        title={t('media.browse.filter.age')}
        options={facets.ages.map((entry) => ({
          id: String(entry.value),
          label: ageLabel(t, entry.value),
          count: entry.count,
        }))}
        selected={choice.ages.map(String)}
        onChange={(ages) => change({ ...choice, ages: ages.map(Number).filter(isAgeStep) })}
        showLabel={showLine(t, section, first.total)}
        onClose={() => setSheet(null)}
      />
      {sortSheet}
    </View>
  )
}

interface BrowseSkeletonProps {
  readonly wide: boolean
  readonly width: number
  readonly rightInset: number
}

const SHADOW_PILLS = 5

/** The section on its way: its filters, its count and order, and its posters, each in its place. */
function BrowseSkeleton({ wide, width, rightInset }: BrowseSkeletonProps): React.JSX.Element {
  const bar = (
    <View style={[styles.bar, styles.barShadow]}>
      <MediaSkeletonText style={styles.count} width={110} />
      <View style={styles.active} />
      <MediaSkeletonText style={styles.count} width={130} />
    </View>
  )
  if (wide)
    return (
      <View style={styles.wide} testID="media-browse-pending">
        <MediaFilterColumnSkeleton />
        <View style={styles.main}>
          {bar}
          <MediaPosterGridSkeleton
            width={width - FILTER_COLUMN_WIDTH}
            minTile={GRID_MIN_TILE_WIDE}
          />
        </View>
      </View>
    )
  return (
    <View style={styles.page} testID="media-browse-pending">
      <View style={[styles.pills, styles.pillShadows]}>
        {skeletonKeys(SHADOW_PILLS).map((pill) => (
          <MediaSkeleton key={pill} style={styles.pillShadow} />
        ))}
      </View>
      {bar}
      <MediaPosterGridSkeleton rightInset={rightInset} />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  wide: { flex: 1, flexDirection: 'row' },
  main: { flex: 1 },
  list: { flex: 1 },
  pillShadows: { flexDirection: 'row', gap: SPACING.md, overflow: 'hidden' },
  // The order's button makes the loaded bar this high.
  barShadow: { height: 44 + SPACING.lg },
  pillShadow: { width: 92, height: 32, borderRadius: RADIUS.pill },
  pills: { paddingLeft: SCREEN_GUTTER, paddingTop: SPACING.lg },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.lg,
    minHeight: 44,
  },
  active: { flex: 1 },
  // On the web a text shrinks by default: the order gives way, never the count.
  count: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium, flexShrink: 0 },
  sort: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    minHeight: 44,
    flexShrink: 1,
  },
  sortText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium, flexShrink: 1 },
  moreFailed: { paddingTop: SPACING.xl },
  moreLoading: { paddingTop: SPACING.xl },
  moreSkeleton: { height: 48 },
})
