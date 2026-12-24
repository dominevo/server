/**
 * MediaHomeScreen — the media home: Continue watching (an episode in progress or
 * the next one after a finished episode), My list and Recently added. A shelf with nothing to say is not drawn; a failed read says so and
 * offers a retry, and an unanswered one shows shadows — never an empty home.
 */
import { cardMenuProps } from './media-card-menu.js'
import { useBottomInset } from './media-bottom-inset.js'
import { MediaErrorState } from './MediaErrorState.js'
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { MediaPoster } from './components/MediaPoster.js'
import { MediaRail } from './components/MediaRail.js'
import { continueCard, episodeCode, formatDuration } from './media-progress.js'
import { albumPath, openPath, playPath, seriesPath } from './media-routes.js'
import { recentBadgeKey } from './media-videos.js'
import {
  ALBUM_WATCH_ACTIONS,
  dedupeContinue,
  singleOutcome,
  watchActions,
} from './media-watched.js'
import { episodeSeriesIds, watchlistRefFor } from './media-watchlist.js'
import { useWatchMenu } from './use-watch-menu.js'
import type { MediaItemSummary } from './media-model.js'
import type { MediaRecentEntry } from '@dominevo/types'
import {
  useContinue,
  useMediaUrls,
  useRecentlyAdded,
  useSeriesMap,
  useWatchlist,
} from './use-media.js'
import { EmptyState, SkeletonBox, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'
import { useMediaNav } from './use-media-nav.js'

export const CONTINUE_TILE = { width: 240, height: 135 } as const
export const POSTER_TILE = { width: 110, height: 165 } as const
/** An item added this recently is badged "New". */
export const NEW_WINDOW_MS = 7 * 24 * 3_600_000

export function MediaHomeScreen(): React.JSX.Element {
  const t = useMediaT()
  const bottomPadding = useBottomInset(SPACING['2xl'])
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const urls = useMediaUrls()
  const cont = useContinue()
  const recent = useRecentlyAdded()
  const watchlist = useWatchlist()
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
  const pending = cont.isPending || recent.isPending
  const continues = React.useMemo(() => dedupeContinue(cont.data ?? []), [cont.data])
  const recents = recent.data ?? []
  // A list that did not answer (or is empty) draws no shelf: My list never blocks the home.
  const listed = watchlist.data?.items ?? []

  if (failed) {
    return (
      <MediaErrorState
        title={t('media.home.loadFailed')}
        onRetry={() => {
          void cont.refetch()
          void recent.refetch()
        }}
      />
    )
  }
  if (!pending && continues.length === 0 && recents.length === 0 && listed.length === 0) {
    return (
      <EmptyState
        icon="clapperboard"
        title={t('media.home.empty')}
        body={t('media.home.emptyBody')}
      />
    )
  }

  return (
    // scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area)
    <ScrollView contentContainerStyle={[styles.page, { paddingBottom: bottomPadding }]}>
      {pending ? (
        <View style={styles.skeletons}>
          <SkeletonBox style={styles.skeletonWide} />
          <SkeletonBox style={styles.skeletonTall} />
        </View>
      ) : null}

      {continues.length > 0 ? (
        <MediaRail title={t('media.home.continue')} testID="media-rail-continue">
          {continues.map((entry) => {
            const { item, progress } = entry
            const card = continueCard(entry)
            return (
              <Pressable
                key={item.id}
                style={styles.continueTile}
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
                  width={CONTINUE_TILE.width}
                  height={CONTINUE_TILE.height}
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

      {listed.length > 0 ? (
        <MediaRail title={t('media.watchlist.home')} testID="media-rail-watchlist">
          {listed.map((item) => (
            <Pressable
              key={item.id}
              style={styles.posterTile}
              accessibilityRole="button"
              accessibilityLabel={item.title}
              onPress={() => open(item)}
              {...cardMenuProps(
                () => openWatchMenu(item, item.progress?.watched === true),
                menuLabel,
              )}
            >
              <MediaPoster
                uri={urls.resolve(item.posterPath)}
                headersFor={urls.headersFor}
                width={POSTER_TILE.width}
                height={POSTER_TILE.height}
              />
              <Text style={[styles.nameSmall, { color: colors.foreground }]} numberOfLines={1}>
                {item.title}
              </Text>
            </Pressable>
          ))}
        </MediaRail>
      ) : null}

      {recents.length > 0 ? (
        <MediaRail title={t('media.home.recent')} testID="media-rail-recent">
          {recents.map((item) => (
            <Pressable
              key={item.id}
              style={styles.posterTile}
              accessibilityRole="button"
              accessibilityLabel={item.title}
              onPress={() => openRecent(item)}
              {...cardMenuProps(
                () => openWatchMenu(item, item.progress?.watched === true),
                menuLabel,
              )}
            >
              <MediaPoster
                uri={urls.resolve(item.posterPath)}
                headersFor={urls.headersFor}
                width={POSTER_TILE.width}
                height={POSTER_TILE.height}
                {...(recentBadgeKey(item) !== null
                  ? { badge: t(recentBadgeKey(item) ?? 'media.home.new') }
                  : Date.now() - item.addedAt < NEW_WINDOW_MS
                    ? { badge: t('media.home.new') }
                    : {})}
              />
              <Text style={[styles.nameSmall, { color: colors.foreground }]} numberOfLines={1}>
                {item.title}
              </Text>
            </Pressable>
          ))}
        </MediaRail>
      ) : null}
      {watchMenu.sheet}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  page: { gap: SPACING['2xl'], paddingTop: SPACING.lg },
  skeletons: { gap: SPACING.lg, paddingHorizontal: SCREEN_GUTTER },
  skeletonWide: {
    width: CONTINUE_TILE.width,
    height: CONTINUE_TILE.height,
    borderRadius: RADIUS.xl,
  },
  skeletonTall: {
    width: POSTER_TILE.width,
    height: POSTER_TILE.height,
    borderRadius: RADIUS.xl,
  },
  continueTile: { width: CONTINUE_TILE.width, gap: SPACING.md },
  posterTile: { width: POSTER_TILE.width, gap: SPACING.md },
  name: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  nameSmall: { fontSize: 13, fontWeight: TYPOGRAPHY.weight.medium },
  sub: { fontSize: TYPOGRAPHY.size.sm },
})
