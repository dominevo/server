/**
 * MediaSeriesScreen — a series: its picture and facts, one button that plays or
 * resumes, the seasons as a row of posters, and the episodes of the chosen season
 * (a virtualized list of fixed rows) with what the caller has watched. The main
 * button resumes the episode in progress; with none it plays the first episode
 * not yet watched. The jump button and a season change land on the first
 * unwatched episode of the season, centred.
 */
import { MediaErrorState } from './MediaErrorState.js'
import { cardMenuProps } from './media-card-menu.js'
import { authedSource, type MediaUrls } from './media-urls.js'
import { useIsFocused } from '@react-navigation/native'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  type LayoutChangeEvent,
  type FlatListHandle,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { MediaPoster } from './components/MediaPoster.js'
import {
  episodeCode,
  formatDuration,
  progressFraction,
  remainingMs,
  resumePositionMs,
  selectPlayEntry,
} from './media-progress.js'
import { playPath } from './media-routes.js'
import {
  EPISODE_ROW_HEIGHT,
  EPISODE_THUMB,
  episodeItemLayout,
  episodeIndexById,
  firstUnwatchedIndex,
  jumpSeason,
  openingSeason,
  overviewNeedsMore,
  resumingEpisode,
  seasonCardPoster,
  seasonLabelKey,
} from './media-series.js'
import {
  episodeOverlay,
  episodeThumbPath,
  markSeason,
  singleOutcome,
  watchActions,
} from './media-watched.js'
import { MediaSeriesInfoSheet } from './components/MediaSeriesInfoSheet.js'
import { MediaBlockedFor } from './components/MediaBlockedFor.js'
import { MediaCastRow } from './components/MediaCastRow.js'
import { MediaSeriesActions } from './components/MediaSeriesActions.js'
import { useMediaDevice } from './use-media-device.js'
import { detailFacts } from './media-watchlist.js'
import { useWatchMenu } from './use-watch-menu.js'
import type { MediaItemSummary, MediaSummaryRow } from './media-model.js'
import {
  useContinue,
  useEpisodes,
  useItem,
  useItemDetails,
  useMediaUrls,
  useSeasons,
  useSetWatchlisted,
} from './use-media.js'
import { Icon, SkeletonBox, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { useLatest } from './use-latest.js'
import { useMediaT } from './use-media-t.js'
import { useMediaHeader, useMediaNav } from './use-media-nav.js'
import { MediaCastBanner } from './components/MediaCastBanner.js'
import { MediaPausedOnCard } from './components/MediaPausedOnCard.js'
import { pausedElsewhere } from './media-continuity.js'
import { useTitleProgress } from './use-title-progress.js'
import { usePlaybackDeviceId } from './use-playback-device.js'
import { MediaCastBar } from './MediaCastBar.js'
import { CAST_BAR_SPACE } from './media-bottom-inset.js'
import { useCastSheet } from './use-cast-sheet.js'
import { useActiveCast } from './use-media-cast.js'

export const HERO_HEIGHT = 320
const SEASON_CARD = { width: 100, height: 150 } as const
const SEASON_FRAME = 2
const FAB_SIZE = 56

export interface MediaSeriesScreenProps {
  readonly seriesId: string
  /** The season to open on (a Continue card of one of its episodes); else the usual choice. */
  readonly season?: number | null
  /** An episode item id to scroll into view once its season has loaded (a NEW EPISODES card). */
  readonly episodeId?: string | null
}

export function MediaSeriesScreen({
  seriesId,
  season: requestedSeason = null,
  episodeId = null,
}: MediaSeriesScreenProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const insets = useSafeAreaInsets()
  const urls = useMediaUrls()
  const item = useItem(seriesId)
  const seasons = useSeasons(seriesId)
  const details = useItemDetails(seriesId)
  const setWatchlisted = useSetWatchlisted()
  const cont = useContinue()
  const resuming = cont.data === undefined ? null : resumingEpisode(cont.data, seriesId)
  const opening = useMemo(
    () =>
      seasons.data === undefined
        ? null
        : openingSeason(seasons.data, requestedSeason, resuming?.item ?? null),
    [seasons.data, resuming?.item, requestedSeason],
  )
  const [picked, setPicked] = useState<number | null>(null)
  const season = picked ?? opening
  const episodes = useEpisodes(seriesId, season)
  const openingEpisodes = useEpisodes(seriesId, opening)
  const entry = useMemo(
    () =>
      resuming !== null
        ? { item: resuming.item, resume: true }
        : openingEpisodes.data === undefined
          ? null
          : selectPlayEntry(openingEpisodes.data),
    [resuming, openingEpisodes.data],
  )

  const detail = item.data
  const watchMenu = useWatchMenu()
  const [infoOpen, setInfoOpen] = useState(false)
  const listRef = useRef<FlatListHandle>(null)
  // The rows sit below the header, whose height the list's offsets start from.
  const [headerHeight, setHeaderHeight] = useState(0)
  // A season was chosen or jumped to: once its episodes are on screen, land on its first unwatched one.
  const landOnUnwatched = useRef(false)
  const episodeList = episodes.data
  // A requested episode is scrolled to once, when its season's rows are on screen; an id not in the list is ignored.
  const landOnEpisode = useRef(episodeId)
  useEffect(() => {
    if (landOnEpisode.current === null || episodeList === undefined || headerHeight === 0) return
    if (season !== opening) return
    const index = episodeIndexById(episodeList, landOnEpisode.current)
    landOnEpisode.current = null
    if (index >= 0) listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true })
  }, [episodeList, season, opening, headerHeight])
  const getItemLayout = useCallback(
    (_data: readonly MediaSummaryRow[] | null | undefined, index: number) =>
      episodeItemLayout(index, headerHeight),
    [headerHeight],
  )
  useEffect(() => {
    if (!landOnUnwatched.current || episodeList === undefined || headerHeight === 0) return
    landOnUnwatched.current = false
    if (episodeList.length === 0) return
    const index = firstUnwatchedIndex(episodeList)
    listRef.current?.scrollToIndex(
      index < 0
        ? { index: 0, viewPosition: 0, animated: true }
        : { index, viewPosition: 0.5, animated: true },
    )
  }, [episodeList, season, headerHeight])
  const chooseSeason = (next: number): void => {
    if (next === season) return
    landOnUnwatched.current = true
    setPicked(next)
  }
  const jumpTo = seasons.data === undefined ? null : jumpSeason(seasons.data, season)
  const goToFirstUnwatched = (): void => {
    if (jumpTo === null) return
    haptics.tap()
    if (jumpTo !== season) chooseSeason(jumpTo)
    else if (episodeList !== undefined) {
      const index = firstUnwatchedIndex(episodeList)
      if (index >= 0)
        listRef.current?.scrollToIndex({
          index,
          viewPosition: 0.5,
          animated: true,
        })
    }
  }
  const seasonRow = (seasons.data ?? []).find((s) => s.seasonNumber === season)
  const seriesWatched = (seasons.data ?? []).reduce((n, s) => n + s.watchedCount, 0)
  const seriesTotal = (seasons.data ?? []).reduce((n, s) => n + s.episodeCount, 0)
  const openSeriesMenu = (): void =>
    watchMenu.open({
      title: detail?.title ?? '',
      actions: watchActions(seriesWatched, seriesTotal),
      run: async (watched) => singleOutcome(await watchMenu.markItem(seriesId, watched)),
      watchlist:
        detail === undefined || detail === null
          ? null
          : {
              itemId: seriesId,
              kind: 'series',
              on: detail.watchlisted === true,
            },
    })
  const openEpisodeMenu = (ep: MediaItemSummary): void =>
    watchMenu.open({
      title: `${episodeCode(ep)} · ${ep.title}`,
      actions: watchActions(ep.progress?.watched === true ? 1 : 0, 1),
      run: async (watched) => singleOutcome(await watchMenu.markItem(ep.id, watched)),
    })
  // The pills are drawn before the episodes arrive (they come from the season row), so the header keeps its height when the list lands.
  const markSeasonNow = (watched: boolean): void => {
    if (seasonRow === undefined || episodes.data === undefined) return
    const list = episodes.data
    watchMenu.apply((w) => markSeason(list, w, watchMenu.markItem), watched)
  }
  const seasonActions =
    seasonRow === undefined ? [] : watchActions(seasonRow.watchedCount, seasonRow.episodeCount)
  // "From the beginning" restarts the episode Resume would continue.
  const fromStart = entry !== null && entry.resume
  const play = (target: MediaItemSummary): void => {
    haptics.tap()
    nav.open(playPath(target.id))
  }
  const onPlayRow = useLatest(play)
  const onMenuRow = useLatest(openEpisodeMenu)

  // The shell's inner bar draws Back and the menu; the hero already carries the title, so the bar is title-less and floats over the hero.
  const onMenu = useLatest(openSeriesMenu)
  const cast = useCastSheet()
  // A computer has the room for "Play on" and the menu beside Play; a phone keeps them in the bar.
  const { computer } = useMediaDevice()
  // Under the player or the remote this page does not keep asking the hub what plays.
  const playing = useActiveCast(useIsFocused())
  // an episode of this series is on a TV: the page says so itself, in place of the bar
  const onTv =
    playing !== null &&
    (entry?.item.id === playing.itemId ||
      (episodes.data ?? []).some((episode) => episode.id === playing.itemId))
      ? playing
      : null
  // The episode to resume was left on another device of this person: the page says where.
  const thisDeviceId = usePlaybackDeviceId()
  // The episode's position is re-read while the page is looked at: the list's own copy is as old
  // as the page. Until that answers the list's is shown, and it claims no playback.
  const live = useTitleProgress(entry !== null && entry.resume ? entry.item.id : null)
  const resumeProgress = live.data ?? entry?.item.progress ?? null
  const elsewhere =
    entry !== null && entry.resume
      ? pausedElsewhere({
          progress: resumeProgress,
          resumeMs: resumePositionMs(resumeProgress, entry.item.durationMs),
          thisDeviceId,
          onTv: onTv !== null,
          fresh: live.fresh,
        })
      : null
  // the bar is drawn over the foot of the page: the list's end and the jump button both clear it
  const barSpace = playing !== null && onTv === null ? CAST_BAR_SPACE : 0
  // On a computer the list ends above the bar: a row of text is never read through it.
  const dock = computer && barSpace > 0 ? insets.bottom + SPACING.lg + barSpace : 0
  const onCast = useLatest((): void => {
    if (entry === null) return
    cast.open({
      itemId: entry.item.id,
      title: `${detail?.title ?? ''} · ${episodeCode(entry.item)}`,
      positionMs: entry.resume ? (entry.item.progress?.positionMs ?? 0) : 0,
    })
  })
  const castable = cast.offered && entry !== null
  const castLabel = t('media.cast.playOn')
  const hasDetail = detail !== null
  const menuLabel = t('media.watch.seriesMenu')
  const actions = useMemo(
    () =>
      hasDetail && !computer
        ? [
            ...(castable
              ? [{ id: 'media-series-cast', icon: 'cast', label: castLabel, onPress: onCast }]
              : []),
            {
              id: 'media-series-menu',
              icon: 'more',
              label: menuLabel,
              onPress: onMenu,
            },
          ]
        : [],
    [hasDetail, computer, castable, castLabel, menuLabel, onMenu, onCast],
  )
  useMediaHeader({ form: 'inner', overlay: true, actions })

  if (item.isError || (item.isSuccess && detail === null)) {
    return (
      <View style={[styles.page, { backgroundColor: colors.background }]}>
        <MediaErrorState title={t('media.series.loadFailed')} onRetry={() => void item.refetch()} />
      </View>
    )
  }

  const seasonCount = seasons.data?.length ?? 0
  const meta = [
    detail?.year ?? null,
    seasonCount > 0 ? t('media.series.seasonCount', { count: seasonCount }) : null,
  ]
    .filter((p) => p !== null)
    .join(' · ')
  const hero = urls.resolve(detail?.fanartPath ?? detail?.posterPath ?? null)
  const seriesPoster = detail?.posterPath ?? null

  const header = (
    <View onLayout={(e: LayoutChangeEvent) => setHeaderHeight(e.nativeEvent.layout.height)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('media.series.info')}
        disabled={detail === undefined || detail === null}
        onPress={() => setInfoOpen(true)}
        style={[styles.hero, { backgroundColor: colors.surface }]}
      >
        {hero !== null ? (
          <Image
            source={authedSource(hero, urls.headersFor)}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
        ) : null}
        <LinearGradient
          colors={[withAlpha(colors.background, 0), colors.background]}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <View style={styles.heroText}>
          {detail === undefined ? (
            <SkeletonBox style={styles.titleSkeleton} />
          ) : (
            <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
              {detail?.title}
            </Text>
          )}
          {meta.length > 0 ? (
            <Text style={[styles.meta, { color: colors.foregroundMuted }]}>{meta}</Text>
          ) : null}
          {detail?.overview ? (
            <Text style={[styles.overview, { color: colors.foregroundMuted }]} numberOfLines={3}>
              {detail.overview}
              {overviewNeedsMore(detail.overview) ? (
                <Text style={{ color: colors.foreground }}>{` ${t('media.series.more')}`}</Text>
              ) : null}
            </Text>
          ) : null}
        </View>
      </Pressable>

      <View style={styles.body}>
        {onTv !== null ? <MediaCastBanner session={onTv} /> : null}
        {elsewhere !== null && entry !== null ? (
          <MediaPausedOnCard paused={elsewhere} onContinue={() => play(entry.item)} />
        ) : null}
        <MediaSeriesActions
          computer={computer}
          playLabel={
            entry === null
              ? null
              : entry.resume
                ? t('media.series.resume', {
                    code: episodeCode(entry.item),
                    time: formatDuration(
                      entry.item.progress === null
                        ? 0
                        : remainingMs(entry.item.progress, entry.item.durationMs),
                    ),
                  })
                : t('media.series.play', { code: episodeCode(entry.item) })
          }
          onPlay={() => entry !== null && play(entry.item)}
          onFromStart={
            entry !== null && fromStart ? () => nav.open(playPath(entry.item.id, 0)) : null
          }
          onCast={castable ? () => onCast() : null}
          onMenu={hasDetail ? () => onMenu() : null}
          watchlisted={detail !== undefined && detail !== null ? detail.watchlisted === true : null}
          onWatchlist={(next) => void setWatchlisted(seriesId, next)}
        />
        {detail !== undefined && detail !== null ? (
          <MediaBlockedFor itemId={seriesId} title={detail.title} />
        ) : null}
        <MediaCastRow details={details.data} resolve={urls.resolve} headersFor={urls.headersFor} />

        {seasonCount > 1 ? (
          // scroll-inset-ok: a horizontal strip, not a screen scroller
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.seasonCards}
          >
            {(seasons.data ?? []).map((s) => {
              const on = s.seasonNumber === season
              return (
                <Pressable
                  key={s.seasonNumber}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  style={styles.seasonCard}
                  onPress={() => {
                    haptics.tap()
                    chooseSeason(s.seasonNumber)
                  }}
                >
                  <View
                    style={[
                      styles.seasonFrame,
                      { borderColor: on ? colors.primary : colors.background },
                    ]}
                  >
                    <MediaPoster
                      uri={urls.resolve(seasonCardPoster(s, seriesPoster))}
                      headersFor={urls.headersFor}
                      width={SEASON_CARD.width}
                      height={SEASON_CARD.height}
                    />
                  </View>
                  <Text
                    style={[styles.seasonName, { color: on ? colors.primary : colors.foreground }]}
                    numberOfLines={1}
                  >
                    {t(seasonLabelKey(s.seasonNumber), {
                      number: s.seasonNumber,
                    })}
                  </Text>
                  <Text style={[styles.seasonCount, { color: colors.foregroundMuted }]}>
                    {t('media.series.seasonProgress', {
                      watched: s.watchedCount,
                      total: s.episodeCount,
                    })}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>
        ) : null}
      </View>

      <View style={styles.episodes}>
        {seasonRow !== undefined ? (
          <>
            <View style={styles.seasonHead}>
              <Text style={[styles.seasonTitle, { color: colors.foregroundMuted }]}>
                {t('media.series.seasonWatched', {
                  number: seasonRow.seasonNumber,
                  watched: seasonRow.watchedCount,
                  total: seasonRow.episodeCount,
                })}
              </Text>
            </View>
            {seasonActions.length > 0 ? (
              <View style={styles.pills}>
                {seasonActions.map((action) => (
                  <Pressable
                    key={action}
                    accessibilityRole="button"
                    accessibilityLabel={t(
                      action === 'watched'
                        ? 'media.series.markSeasonWatched'
                        : 'media.series.markSeasonUnwatched',
                    )}
                    style={[styles.pill, { borderColor: colors.border }]}
                    onPress={() => {
                      haptics.tap()
                      markSeasonNow(action === 'watched')
                    }}
                  >
                    <Text style={[styles.pillText, { color: colors.foreground }]}>
                      {t(
                        action === 'watched'
                          ? 'media.series.markSeasonWatched'
                          : 'media.series.markSeasonUnwatched',
                      )}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
      </View>
    </View>
  )

  const empty = episodes.isError ? (
    <View style={styles.episodes}>
      <MediaErrorState
        title={t('media.series.episodesFailed')}
        onRetry={() => void episodes.refetch()}
      />
    </View>
  ) : episodes.data === undefined ? (
    <View style={styles.episodes}>
      <SkeletonBox style={styles.episodeSkeleton} />
    </View>
  ) : null

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      {/* scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area) */}
      <FlatList
        ref={listRef}
        testID="media-series-list"
        style={dock > 0 ? { marginBottom: dock } : undefined}
        data={episodes.data ?? []}
        keyExtractor={(ep) => ep.id}
        getItemLayout={getItemLayout}
        onScrollToIndexFailed={({ index }) =>
          listRef.current?.scrollToOffset({
            offset: episodeItemLayout(index, headerHeight).offset,
            animated: true,
          })
        }
        initialNumToRender={12}
        windowSize={7}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentContainerStyle={{
          paddingBottom: insets.bottom + SPACING['3xl'] + (dock > 0 ? 0 : barSpace),
        }}
        renderItem={({ item: ep }) => (
          <EpisodeRow
            episode={ep}
            onPlay={onPlayRow}
            onMenu={onMenuRow}
            thumb={urls.resolve(episodeThumbPath(ep, detail))}
            headersFor={urls.headersFor}
          />
        )}
      />
      {jumpTo !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('media.series.next')}
          onPress={goToFirstUnwatched}
          style={[
            styles.fab,
            {
              bottom: insets.bottom + SPACING.xl + barSpace,
              backgroundColor: colors.primary,
            },
          ]}
        >
          <Icon name="arrow-down" size={22} color={colors.primaryForeground} />
        </Pressable>
      ) : null}
      <MediaSeriesInfoSheet
        info={
          infoOpen && detail !== undefined && detail !== null
            ? {
                title: detail.title,
                meta,
                overview: detail.overview ?? null,
                watched: seriesWatched,
                total: seriesTotal,
                facts: detailFacts(details.data),
              }
            : null
        }
        onClose={() => setInfoOpen(false)}
      />
      {watchMenu.sheet}
      {cast.sheet}
      <MediaCastBar exceptItemId={onTv?.itemId} />
    </View>
  )
}

interface EpisodeRowProps {
  readonly episode: MediaSummaryRow
  readonly thumb: string | null
  readonly headersFor: MediaUrls['headersFor']
  /** The publish date of an album video, shown first in the meta line; an episode has none. */
  readonly date?: string | null
  readonly onPlay: (episode: MediaItemSummary) => void
  readonly onMenu: (episode: MediaItemSummary) => void
}

export const EpisodeRow = React.memo(function EpisodeRow({
  episode,
  thumb,
  headersFor,
  date = null,
  onPlay,
  onMenu,
}: EpisodeRowProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const progress = episode.progress
  const watched = progress?.watched === true
  const fraction = progressFraction(progress, episode.durationMs)
  const overlay = episodeOverlay(episode, fraction)
  const parts: string[] = []
  if (date !== null) parts.push(date)
  if (episode.durationMs !== null) parts.push(formatDuration(episode.durationMs))
  if (!episode.playable) parts.push(t('media.series.unavailable'))
  else if (watched) parts.push(t('media.series.watched'))
  else if (progress !== null && fraction > 0)
    parts.push(
      t('media.series.left', {
        time: formatDuration(remainingMs(progress, episode.durationMs)),
      }),
    )
  return (
    <View style={styles.rowSlot}>
      <View style={[styles.row, { borderBottomColor: colors.borderSubtle }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !episode.playable }}
          disabled={!episode.playable}
          style={[styles.rowMain, { opacity: episode.playable ? 1 : 0.5 }]}
          onPress={() => onPlay(episode)}
          {...cardMenuProps(() => onMenu(episode), t('media.common.options'))}
        >
          <MediaPoster
            uri={thumb}
            headersFor={headersFor}
            width={EPISODE_THUMB.width}
            height={EPISODE_THUMB.height}
            {...(overlay.kind === 'progress' ? { progress: overlay.fraction } : {})}
            {...(overlay.kind === 'watched' ? { watchedLabel: t('media.series.watched') } : {})}
          />
          <View style={styles.rowText}>
            <Text style={[styles.rowTitle, { color: colors.foreground }]} numberOfLines={1}>
              {episode.episodeNumber === null
                ? episode.title
                : `${episode.episodeNumber} · ${episode.title}`}
            </Text>
            <Text style={[styles.rowMeta, { color: colors.foregroundMuted }]} numberOfLines={1}>
              {parts.join(' · ')}
            </Text>
            {episode.overview !== undefined &&
            episode.overview !== null &&
            episode.overview.length > 0 ? (
              <Text
                style={[styles.rowOverview, { color: colors.foregroundMuted }]}
                numberOfLines={2}
              >
                {episode.overview}
              </Text>
            ) : null}
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('media.watch.episodeMenu')}
          hitSlop={SPACING.sm}
          style={styles.menuButton}
          onPress={() => onMenu(episode)}
        >
          <Icon name="ellipsis" size={20} color={colors.foregroundMuted} />
        </Pressable>
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  page: { flex: 1 },
  hero: { height: HERO_HEIGHT, justifyContent: 'flex-end' },
  heroText: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingBottom: SPACING.lg,
    gap: SPACING.md,
  },
  title: { fontSize: 26, fontWeight: TYPOGRAPHY.weight.bold },
  titleSkeleton: { height: 30, width: 220 },
  meta: { fontSize: 13 },
  body: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.lg,
    gap: SPACING.lg,
  },
  overview: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20 },
  pills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.md,
    paddingTop: SPACING.md,
  },
  pill: {
    height: 36,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: {
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  fab: {
    position: 'absolute',
    right: SPACING.xl,
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowOverview: { fontSize: TYPOGRAPHY.size.sm },
  seasonCards: { gap: SPACING.lg },
  seasonCard: { width: SEASON_CARD.width + 2 * SEASON_FRAME, gap: SPACING.xs },
  seasonFrame: { borderWidth: SEASON_FRAME, borderRadius: RADIUS.xl },
  seasonName: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  seasonCount: { fontSize: TYPOGRAPHY.size.xs },
  episodes: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.lg },
  episodeSkeleton: { height: 68 },
  rowSlot: { height: EPISODE_ROW_HEIGHT, paddingHorizontal: SCREEN_GUTTER },
  row: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: SPACING.xl,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
  },
  rowText: { flex: 1, gap: SPACING.sm },
  rowTitle: {
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  rowMeta: { fontSize: TYPOGRAPHY.size.sm },
  menuButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seasonHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  seasonTitle: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
})
