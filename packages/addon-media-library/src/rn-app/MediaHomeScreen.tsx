/**
 * MediaHomeScreen — the media home: Continue watching, Next episode and Recently
 * added. A shelf with nothing to say is not drawn; a failed read says so and
 * offers a retry, and an unanswered one shows shadows — never an empty home.
 */
import { MediaErrorState } from './MediaErrorState.js'
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { MediaPoster } from './components/MediaPoster.js'
import { MediaRail } from './components/MediaRail.js'
import { MEDIA_CAPSULE_FOOTPRINT } from './components/MediaCapsule.js'
import { episodeCode, formatDuration, progressFraction, remainingMs } from './media-progress.js'
import { openPath, playPath } from './media-routes.js'
import { dedupeContinue, singleOutcome, watchActions } from './media-watched.js'
import { episodeSeriesIds, watchlistRefFor } from './media-watchlist.js'
import { useWatchMenu } from './use-watch-menu.js'
import type { MediaItemSummary } from './media-model.js'
import {
  useContinue,
  useMediaUrls,
  useNextUp,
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
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const urls = useMediaUrls()
  const cont = useContinue()
  const recent = useRecentlyAdded()
  const nextUp = useNextUp(cont.data)
  const watchlist = useWatchlist()
  const seriesIds = React.useMemo(
    () => [
      ...(cont.data ?? []).map((e) => e.item.seriesId),
      ...nextUp.items.map((i) => i.seriesId),
      ...episodeSeriesIds(recent.data ?? []),
      ...episodeSeriesIds(watchlist.data?.items ?? []),
    ],
    [cont.data, nextUp.items, recent.data, watchlist.data],
  )
  const series = useSeriesMap(seriesIds)

  const open = (item: MediaItemSummary): void => {
    haptics.tap()
    nav.open(openPath(item))
  }
  const play = (item: MediaItemSummary): void => {
    haptics.tap()
    nav.open(playPath(item.id))
  }
  const watchMenu = useWatchMenu()
  const openWatchMenu = (item: MediaItemSummary, watched: boolean): void => {
    const inSeries = item.kind === 'episode' && item.seriesId !== null
    const target = inSeries ? item.seriesId! : item.id
    watchMenu.open({
      title: seriesTitle(item),
      actions: inSeries ? watchMenu.seriesActions(target) : watchActions(watched ? 1 : 0, 1),
      run: async (mark) => singleOutcome(await watchMenu.markItem(target, mark)),
      watchlist: watchlistRefFor(
        item,
        item.seriesId !== null ? series.get(item.seriesId) : undefined,
      ),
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
    <ScrollView
      contentContainerStyle={[
        styles.page,
        { paddingBottom: MEDIA_CAPSULE_FOOTPRINT + SPACING['2xl'] },
      ]}
    >
      {pending ? (
        <View style={styles.skeletons}>
          <SkeletonBox style={styles.skeletonWide} />
          <SkeletonBox style={styles.skeletonTall} />
        </View>
      ) : null}

      {continues.length > 0 ? (
        <MediaRail title={t('media.home.continue')} testID="media-rail-continue">
          {continues.map(({ item, progress }) => (
            <Pressable
              key={item.id}
              style={styles.continueTile}
              accessibilityRole="button"
              accessibilityLabel={`${seriesTitle(item)}, ${t('media.home.continueLeft', { time: formatDuration(remainingMs(progress, item.durationMs)) })}`}
              onPress={() => open(item)}
              onLongPress={() => openWatchMenu(item, progress.watched)}
            >
              <MediaPoster
                uri={posterOf(item)}
                headersFor={urls.headersFor}
                onPlay={() => play(item)}
                playLabel={t('media.home.resume', { title: seriesTitle(item) })}
                width={CONTINUE_TILE.width}
                height={CONTINUE_TILE.height}
                progress={progressFraction(progress, item.durationMs)}
                caption={`-${formatDuration(remainingMs(progress, item.durationMs))}`}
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
          ))}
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
              onLongPress={() => openWatchMenu(item, item.progress?.watched === true)}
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

      {nextUp.items.length > 0 ? (
        <MediaRail title={t('media.home.nextUp')} testID="media-rail-next">
          {nextUp.items.map((item) => (
            <Pressable
              key={item.id}
              style={styles.posterTile}
              accessibilityRole="button"
              accessibilityLabel={`${seriesTitle(item)} ${episodeCode(item)}`}
              onPress={() => open(item)}
            >
              <MediaPoster
                uri={posterOf(item)}
                headersFor={urls.headersFor}
                width={POSTER_TILE.width}
                height={POSTER_TILE.height}
              />
              <Text style={[styles.nameSmall, { color: colors.foreground }]} numberOfLines={1}>
                {seriesTitle(item)}
              </Text>
              <Text style={[styles.sub, { color: colors.foregroundMuted }]}>
                {episodeCode(item)}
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
              onPress={() => open(item)}
              onLongPress={() => openWatchMenu(item, item.progress?.watched === true)}
            >
              <MediaPoster
                uri={urls.resolve(item.posterPath)}
                headersFor={urls.headersFor}
                width={POSTER_TILE.width}
                height={POSTER_TILE.height}
                {...(Date.now() - item.addedAt < NEW_WINDOW_MS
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
  skeletonTall: { width: POSTER_TILE.width, height: POSTER_TILE.height, borderRadius: RADIUS.xl },
  continueTile: { width: CONTINUE_TILE.width, gap: SPACING.md },
  posterTile: { width: POSTER_TILE.width, gap: SPACING.md },
  name: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  nameSmall: { fontSize: 13, fontWeight: TYPOGRAPHY.weight.medium },
  sub: { fontSize: TYPOGRAPHY.size.sm },
})
