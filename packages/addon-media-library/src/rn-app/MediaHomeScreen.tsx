/**
 * MediaHomeScreen — the media home: Continue watching (an episode in progress or
 * the next one after a finished episode), My list, Recently added, and the shelves cut from the
 * library itself (films and comedies not watched yet, series to finish), under the title being
 * watched, or the last added, on a computer. Each has its full list
 * behind it. A shelf with nothing to say is not drawn; a failed read says so and offers a retry,
 * and an unanswered one shows shadows — never an empty home. Each shelf waits in its own place, in
 * its own shape: one that is late moves nothing that is already there.
 */
import { cardMenuProps } from './media-card-menu.js'
import { useBottomInset } from './media-bottom-inset.js'
import { MediaErrorState } from './MediaErrorState.js'
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native'
import { SPACING, TYPOGRAPHY } from './media-tokens.js'
import { MediaHomeHero, MediaHomeHeroSkeleton } from './components/MediaHomeHero.js'
import { MediaPoster } from './components/MediaPoster.js'
import { MediaPosterShelf, MediaPosterShelfSkeleton } from './components/MediaPosterShelf.js'
import { MediaRail, MediaRailSkeleton } from './components/MediaRail.js'
import { COMPUTER_TILES, LIST_TITLE_KEY, PHONE_TILES, homeHero, isWatched } from './media-home.js'
import { continueCard, episodeCode, formatDuration } from './media-progress.js'
import {
  albumPath,
  listPath,
  openPath,
  playPath,
  seriesPath,
  type MediaListParams,
} from './media-routes.js'
import { recentBadgeKey } from './media-videos.js'
import {
  ALBUM_WATCH_ACTIONS,
  dedupeContinue,
  singleOutcome,
  watchActions,
} from './media-watched.js'
import { episodeSeriesIds, watchlistRefFor } from './media-watchlist.js'
import { useWatchMenu } from './use-watch-menu.js'
import type { BrowsePage } from './media-browse.js'
import type { MediaItemSummary } from './media-model.js'
import type { MediaRecentEntry } from '@dominevo/types'
import {
  useContinue,
  useMediaUrls,
  useRecentlyAdded,
  useSeriesMap,
  useWatchlist,
} from './use-media.js'
import { EmptyState, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaDevice } from './use-media-device.js'
import { useHomeShelves } from './use-media-home.js'
import { useKeptScroll } from './use-kept-scroll.js'
import { hiddenLine, isUnreadableLimit } from './media-age.js'
import { useMyAge } from './use-age-limits.js'
import { useMediaT } from './use-media-t.js'
import { useMediaNav } from './use-media-nav.js'

/** An item added this recently is badged "New". */
export const NEW_WINDOW_MS = 7 * 24 * 3_600_000

interface LibraryShelf {
  readonly params: MediaListParams
  readonly page: BrowsePage | null
  readonly waiting: boolean
}

export function MediaHomeScreen(): React.JSX.Element {
  const t = useMediaT()
  const { mine } = useMyAge()
  const bottomPadding = useBottomInset(SPACING['2xl'])
  const scroll = useKeptScroll()
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const urls = useMediaUrls()
  const cont = useContinue()
  const recent = useRecentlyAdded()
  const watchlist = useWatchlist()
  const shelves = useHomeShelves()
  const { computer } = useMediaDevice()
  const tiles = computer ? COMPUTER_TILES : PHONE_TILES
  const seriesIds = React.useMemo(
    () => [
      ...(cont.data ?? []).map((e) => e.item.seriesId),
      ...episodeSeriesIds(recent.data ?? []),
      ...episodeSeriesIds(watchlist.data?.items ?? []),
    ],
    [cont.data, recent.data, watchlist.data],
  )
  const series = useSeriesMap(seriesIds)

  const open = (item: MediaItemSummary): void => {
    haptics.tap()
    nav.open(openPath(item))
  }
  /** A series with new episodes opens on its first new episode: the season, with that row scrolled into view. */
  const openRecent = (item: MediaRecentEntry): void => {
    if (item.reason !== 'newEpisodes') return open(item)
    haptics.tap()
    if (item.kind === 'album') return nav.open(albumPath(item.id))
    nav.open(
      seriesPath(
        item.id,
        item.targetEpisode?.seasonNumber ?? null,
        item.targetEpisode?.itemId ?? null,
      ),
    )
  }
  const play = (item: MediaItemSummary): void => {
    haptics.tap()
    nav.open(playPath(item.id))
  }
  const watchMenu = useWatchMenu()
  const menuLabel = t('media.common.options')
  const openWatchMenu = (item: MediaItemSummary, watched: boolean, fromContinue = false): void => {
    const inSeries = item.kind === 'episode' && item.seriesId !== null
    const target = inSeries ? item.seriesId! : item.id
    watchMenu.open({
      title: seriesTitle(item),
      actions: inSeries
        ? watchMenu.seriesActions(target)
        : item.kind === 'album'
          ? ALBUM_WATCH_ACTIONS
          : watchActions(watched ? 1 : 0, 1),
      run: async (mark) => singleOutcome(await watchMenu.markItem(target, mark)),
      watchlist: watchlistRefFor(
        item,
        item.seriesId !== null ? series.get(item.seriesId) : undefined,
      ),
      ...(fromContinue ? { continueOf: { id: item.id, seriesId: item.seriesId } } : {}),
    })
  }
  const seriesTitle = (item: MediaItemSummary): string =>
    (item.seriesId !== null ? series.get(item.seriesId)?.title : undefined) ?? item.title
  const posterOf = (item: MediaItemSummary): string | null =>
    urls.resolve(
      item.posterPath ??
        (item.seriesId !== null ? (series.get(item.seriesId)?.posterPath ?? null) : null),
    )

  const failed = cont.isError && recent.isError
  const { waiting } = shelves
  const pending =
    cont.isPending ||
    recent.isPending ||
    watchlist.isPending ||
    waiting.movies ||
    waiting.comedies ||
    waiting.series
  const continues = React.useMemo(() => dedupeContinue(cont.data ?? []), [cont.data])
  const recents = recent.data ?? []
  // Only on a computer, and only once the hub said what is being watched: "added last" stands in
  // for nothing being watched, not for an answer that never came.
  const hero = computer && cont.data !== undefined ? homeHero(continues, recents) : null
  const heroWaits =
    computer && hero === null && (cont.isPending || (cont.data !== undefined && recent.isPending))
  // A list that did not answer (or is empty) draws no shelf: My list never blocks the home.
  const listed = watchlist.data?.items ?? []
  // The shelves cut from the library itself; one with nothing in it is not drawn, one on its way is a shadow.
  const candidates: readonly LibraryShelf[] = [
    { params: { id: 'unwatched-movies' }, page: shelves.movies, waiting: waiting.movies },
    {
      params: { id: 'comedies', ...(shelves.comedy !== null ? { genre: shelves.comedy } : {}) },
      page: shelves.comedies,
      waiting: waiting.comedies,
    },
    { params: { id: 'series-to-finish' }, page: shelves.series, waiting: waiting.series },
  ]
  const seeAll = (params: MediaListParams) => ({
    onSeeAll: (): void => nav.open(listPath(params)),
  })
  // The lists behind Continue and Recently added are the hub's browse: an older hub has none.
  const seeBrowse = (params: MediaListParams) => (shelves.canBrowse ? seeAll(params) : {})
  const openPosterMenu = (item: MediaItemSummary): void => openWatchMenu(item, isWatched(item))
  const badgeOf = (item: MediaRecentEntry): string | null => {
    const key = recentBadgeKey(item)
    if (key !== null) return t(key)
    return Date.now() - item.addedAt < NEW_WINDOW_MS ? t('media.home.new') : null
  }

  if (failed) {
    return (
      <MediaErrorState
        title={t(
          isUnreadableLimit(cont.error) ? 'media.age.mineUnreadable' : 'media.home.loadFailed',
        )}
        onRetry={() => {
          void cont.refetch()
          void recent.refetch()
        }}
      />
    )
  }
  const nothing =
    continues.length === 0 &&
    recents.length === 0 &&
    listed.length === 0 &&
    candidates.every(({ page }) => page === null || page.items.length === 0)
  // Nothing is said to be empty while a shelf is still on its way.
  if (!pending && nothing) {
    const free = mine.kind === 'none'
    const body = free ? t('media.home.emptyBody') : hiddenLine(t, mine)
    return (
      <EmptyState
        icon="clapperboard"
        title={t(free ? 'media.home.empty' : 'media.age.nothingShown')}
        {...(body === null ? {} : { body })}
      />
    )
  }

  return (
    // scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area)
    <ScrollView
      ref={scroll.ref}
      onScroll={scroll.onScroll}
      scrollEventThrottle={64}
      contentContainerStyle={[styles.page, { paddingBottom: bottomPadding }]}
    >
      {hero !== null ? <MediaHomeHero hero={hero} /> : null}
      {heroWaits ? <MediaHomeHeroSkeleton /> : null}

      {cont.isPending ? (
        <MediaRailSkeleton
          tile={tiles.wide}
          lines={[styles.name, styles.sub]}
          testID="media-rail-continue-pending"
        />
      ) : continues.length > 0 ? (
        <MediaRail
          title={t('media.home.continue')}
          testID="media-rail-continue"
          {...seeBrowse({ id: 'continue' })}
        >
          {continues.map((entry) => {
            const { item, progress } = entry
            const card = continueCard(entry)
            return (
              <Pressable
                key={item.id}
                style={[styles.continueTile, { width: tiles.wide.width }]}
                accessibilityRole="button"
                accessibilityLabel={`${seriesTitle(item)}, ${
                  card.kind === 'upNext'
                    ? t('media.home.upNext')
                    : t('media.home.continueLeft', {
                        time: formatDuration(card.remainingMs),
                      })
                }`}
                onPress={() => open(item)}
                {...cardMenuProps(() => openWatchMenu(item, progress.watched, true), menuLabel)}
              >
                <MediaPoster
                  uri={posterOf(item)}
                  headersFor={urls.headersFor}
                  onPlay={() => play(item)}
                  playLabel={
                    card.kind === 'upNext'
                      ? t('media.home.play', { title: seriesTitle(item) })
                      : t('media.home.resume', { title: seriesTitle(item) })
                  }
                  width={tiles.wide.width}
                  height={tiles.wide.height}
                  {...(card.kind === 'upNext'
                    ? { badge: t('media.home.upNext') }
                    : {
                        progress: card.fraction,
                        caption: `-${formatDuration(card.remainingMs)}`,
                      })}
                />
                <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
                  {seriesTitle(item)}
                </Text>
                <Text style={[styles.sub, { color: colors.foregroundMuted }]} numberOfLines={1}>
                  {item.kind === 'episode'
                    ? `${episodeCode(item)} · ${item.title}`
                    : [item.year, item.durationMs !== null ? formatDuration(item.durationMs) : null]
                        .filter((p) => p !== null)
                        .join(' · ')}
                </Text>
              </Pressable>
            )
          })}
        </MediaRail>
      ) : null}

      {watchlist.isPending ? (
        <MediaPosterShelfSkeleton tile={tiles.poster} testID="media-rail-watchlist-pending" />
      ) : listed.length > 0 ? (
        <MediaPosterShelf
          title={t(LIST_TITLE_KEY['my-list'])}
          testID="media-rail-watchlist"
          items={listed}
          tile={tiles.poster}
          {...(watchlist.data !== undefined ? { count: watchlist.data.total } : {})}
          {...seeAll({ id: 'my-list' })}
          onOpen={open}
          onMenu={openPosterMenu}
        />
      ) : null}

      {recent.isPending ? (
        <MediaPosterShelfSkeleton tile={tiles.poster} testID="media-rail-recent-pending" />
      ) : recents.length > 0 ? (
        <MediaPosterShelf
          title={t(LIST_TITLE_KEY.recent)}
          testID="media-rail-recent"
          items={recents}
          tile={tiles.poster}
          {...seeBrowse({ id: 'recent' })}
          onOpen={openRecent}
          onMenu={openPosterMenu}
          badgeOf={badgeOf}
        />
      ) : null}

      {candidates.map(({ params, page, waiting: late }) =>
        late ? (
          <MediaPosterShelfSkeleton
            key={params.id}
            tile={tiles.poster}
            testID={`media-rail-${params.id}-pending`}
          />
        ) : page === null || page.items.length === 0 ? null : (
          <MediaPosterShelf
            key={params.id}
            title={t(LIST_TITLE_KEY[params.id])}
            testID={`media-rail-${params.id}`}
            items={page.items}
            tile={tiles.poster}
            count={page.total}
            {...seeAll(params)}
            onOpen={open}
            onMenu={openPosterMenu}
          />
        ),
      )}
      {watchMenu.sheet}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  page: { gap: SPACING['2xl'], paddingTop: SPACING.lg },
  continueTile: { gap: SPACING.md },
  name: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  sub: { fontSize: TYPOGRAPHY.size.sm },
})
