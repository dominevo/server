/**
 * MediaSeriesScreen — a series: its picture and facts, one button that plays or resumes, the
 * seasons (posters on a phone, pills on a computer) and the episodes of the chosen one: a
 * virtualized list of fixed rows with what the caller has watched, the ones the library lacks set
 * among them. The main button resumes the episode in progress; with none it plays the first episode
 * not yet watched. The jump button and a season change land on the first unwatched episode of the
 * season, centred. A mark never moves the season on screen, while the main button follows what is
 * left to watch, also into the next season.
 */
import { MediaErrorState } from './MediaErrorState.js'
import { authedSource } from './media-urls.js'
import { useIsFocused } from '@react-navigation/native'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  type LayoutChangeEvent,
  type FlatListHandle,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AbsentEpisodeRow, EpisodeRow, EpisodeRowsSkeleton } from './components/MediaEpisodeRow.js'
import { MediaFactsBox } from './components/MediaFactsBox.js'
import { MediaAnnouncedSeason } from './components/MediaAnnouncedSeason.js'
import { MediaSeasonPicker } from './components/MediaSeasonPicker.js'
import { MediaStartTracksRow } from './components/MediaStartTracksRow.js'
import {
  MediaTitleBackdrop,
  MediaTitlePoster,
  SERIES_POSTER_WIDTH,
  titlePosterWidth,
} from './components/MediaTitleBackdrop.js'
import { MediaGenrePills, MediaTitleMeta } from './components/MediaTitleMeta.js'
import { seasonChoices, seriesRows, type SeriesRow } from './media-absent.js'
import { useMediaFrame } from './media-frame.js'
import { useAbsentEpisodes } from './use-absent-episodes.js'
import { useTitleFacts } from './use-title-facts.js'
import {
  episodeCode,
  formatDuration,
  remainingMs,
  movieEntry,
  resumePositionMs,
  selectPlayEntry,
} from './media-progress.js'
import { playPath } from './media-routes.js'
import {
  PHONE_EPISODE_ROW,
  computerEpisodeRow,
  episodeItemLayout,
  episodeIndexById,
  firstUnwatchedIndex,
  jumpSeason,
  openingSeason,
  overviewNeedsMore,
  resumingEpisode,
  seasonLabelKey,
} from './media-series.js'
import { episodeThumbPath, singleOutcome, watchActions, type WatchAction } from './media-watched.js'
import { MediaSeriesInfoSheet } from './components/MediaSeriesInfoSheet.js'
import { MediaEpisodeSheet } from './components/MediaEpisodeSheet.js'
import { MediaBlockedFor } from './components/MediaBlockedFor.js'
import { MediaCoverSheet } from './components/MediaCoverSheet.js'
import { MediaCastRow, MediaCastRowSkeleton } from './components/MediaCastRow.js'
import { MediaSeriesActions } from './components/MediaSeriesActions.js'
import { useMediaDevice } from './use-media-device.js'
import { detailFacts, ratingAndRuntime } from './media-watchlist.js'
import { useWatchMenu } from './use-watch-menu.js'
import { useFilesMenu } from './use-files-menu.js'
import { useFilesAdmin } from './use-media-files.js'
import type { MediaMenuEntry, MediaMenuSection } from './components/MediaWatchSheet.js'
import type { MediaItemSummary } from './media-model.js'
import {
  useContinue,
  useEpisodes,
  useItem,
  useItemDetails,
  useMediaUrls,
  useSeasons,
  useSetWatchlisted,
} from './use-media.js'
import { Icon, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { useLatest } from './use-latest.js'
import { useMediaT } from './use-media-t.js'
import { useMediaHeader, useMediaNav } from './use-media-nav.js'
import { MediaSkeleton, MediaSkeletonText } from './components/MediaSkeleton.js'
import { MediaCastBanner } from './components/MediaCastBanner.js'
import { MediaPausedOnCard } from './components/MediaPausedOnCard.js'
import { pausedElsewhere } from './media-continuity.js'
import { useTitleProgress } from './use-title-progress.js'
import { usePlaybackDeviceId } from './use-playback-device.js'
import { MediaCastBar } from './MediaCastBar.js'
import { CAST_BAR_SPACE } from './media-bottom-inset.js'
import { useCastSheet } from './use-cast-sheet.js'
import { useActiveCast } from './use-media-cast.js'

export const HERO_HEIGHT = 240
const WIDE_TITLE = 34
/** Below the bar that floats over a computer's page. */
const WIDE_TOP = 72
/** Room for the facts under the poster when a season has few rows. */
const WIDE_FACTS_SPACE = 240
const POSTER_RATIO = 1.5
const FAB_SIZE = 56
const TITLE_SHADOW = 220
const META_SHADOW = 160

export interface MediaSeriesScreenProps {
  readonly seriesId: string
  /** The season to open on (a Continue card of one of its episodes); else the usual choice. */
  readonly season?: number | null
  /** An episode item id to scroll into view once its season has loaded (a NEW EPISODES card). */
  readonly episodeId?: string | null
}

const NOT_HELD = { id: '', playable: false, progress: null } as const
const heldOf = (rows: readonly SeriesRow[]) =>
  rows.map((row) => (row.kind === 'episode' ? row.episode : NOT_HELD))
/** The same choices as over the episodes, by the row they stand on: an absent row takes a place. */
const unwatchedRowIndex = (rows: readonly SeriesRow[]): number => firstUnwatchedIndex(heldOf(rows))
const episodeRowIndex = (rows: readonly SeriesRow[], id: string): number =>
  episodeIndexById(heldOf(rows), id)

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
  // A mark moves Continue watching, and with it the season the page would open on: the season on
  // screen is held from the first mark, so nothing is taken from under the person. What the main
  // button plays is not held: it follows the computed opening.
  const [held, setHeld] = useState<number | null>(null)
  const computedOpening = useMemo(
    () =>
      seasons.data === undefined
        ? null
        : openingSeason(seasons.data, requestedSeason, resuming?.item ?? null),
    [seasons.data, resuming?.item, requestedSeason],
  )
  const shownOpening = held ?? computedOpening
  const [picked, setPicked] = useState<number | null>(null)
  // An announced season has nothing to list: it is chosen to read its card.
  const [announcedPick, setAnnouncedPick] = useState<number | null>(null)
  // The seasons are read from the season the page opened on, so choosing another does not take one
  // away while its own answer is on the way.
  const lackingSeasons = useAbsentEpisodes(seriesId, shownOpening).absent
  const choices = useMemo(
    () => seasonChoices(seasons.data ?? [], lackingSeasons),
    [seasons.data, lackingSeasons],
  )
  const pickedChoice = choices.find((choice) => choice.seasonNumber === announcedPick)
  const announced = pickedChoice?.announced ?? null
  // One that was picked while it was announced and is a real season now is shown as one.
  const arrived = pickedChoice !== undefined && announced === null ? announcedPick : null
  const season = arrived ?? picked ?? shownOpening
  const episodes = useEpisodes(seriesId, season)
  const openingEpisodes = useEpisodes(seriesId, computedOpening)
  const known = useMemo(
    () =>
      resuming !== null
        ? { item: resuming.item, resume: true }
        : openingEpisodes.data === undefined
          ? null
          : selectPlayEntry(openingEpisodes.data),
    [resuming, openingEpisodes.data],
  )
  // A mark can move the opening to the next season: until its episodes answer, the button keeps
  // what it had, so no loader takes its place.
  const lastKnown = useRef(known)
  if (known !== null) lastKnown.current = known
  const entry = known ?? (openingEpisodes.isPending ? lastKnown.current : null)

  const detail = item.data
  const watchMenu = useWatchMenu()
  const [infoOpen, setInfoOpen] = useState(false)
  const listRef = useRef<FlatListHandle>(null)
  // The rows sit below the header, whose height the list's offsets start from.
  const [headerHeight, setHeaderHeight] = useState(0)
  // A season was chosen or jumped to: once its episodes are on screen, land on its first unwatched one.
  const landOnUnwatched = useRef(false)
  // What the library lacks, set among the episodes once those are read.
  const lacking = useAbsentEpisodes(seriesId, season)
  const rows = useMemo(
    () =>
      episodes.data === undefined || announced !== null
        ? []
        : seriesRows(episodes.data, lacking.absent, season),
    [episodes.data, lacking.absent, season, announced],
  )
  // The library's own episodes are enough to land on: what is absent may take long to be known, and
  // the list is not scrolled again when it is.
  const landable = episodes.data !== undefined ? rows : undefined
  // A computer has the room for "Play on" and the menu beside Play; a phone keeps them in the bar.
  const { computer } = useMediaDevice()
  const { contentWidth } = useMediaFrame()
  const posterWidth = titlePosterWidth(contentWidth, SERIES_POSTER_WIDTH)
  const size = useMemo(
    () => (computer ? computerEpisodeRow(SPACING['3xl'] * 2 + posterWidth) : PHONE_EPISODE_ROW),
    [computer, posterWidth],
  )
  // A requested episode is scrolled to once, when its season's rows are on screen; an id not in the list is ignored.
  const landOnEpisode = useRef(episodeId)
  useEffect(() => {
    if (landOnEpisode.current === null || landable === undefined || headerHeight === 0) return
    if (season !== shownOpening) return
    const index = episodeRowIndex(landable, landOnEpisode.current)
    landOnEpisode.current = null
    if (index >= 0) listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true })
  }, [landable, season, shownOpening, headerHeight])
  const getItemLayout = useCallback(
    (_data: readonly SeriesRow[] | null | undefined, index: number) =>
      episodeItemLayout(index, headerHeight, size.height),
    [headerHeight, size.height],
  )
  useEffect(() => {
    if (!landOnUnwatched.current || landable === undefined || headerHeight === 0) return
    landOnUnwatched.current = false
    if (landable.length === 0) return
    const index = unwatchedRowIndex(landable)
    listRef.current?.scrollToIndex(
      index < 0
        ? { index: 0, viewPosition: 0, animated: true }
        : { index, viewPosition: 0.5, animated: true },
    )
  }, [landable, season, headerHeight])
  const chooseSeason = (next: number): void => {
    const card = choices.find((choice) => choice.seasonNumber === next)?.announced ?? null
    setAnnouncedPick(card === null ? null : next)
    // The season under it stays: the buttons and the menu keep speaking of that one.
    if (card !== null) return
    if (next !== season) landOnUnwatched.current = true
    else if (arrived === null) return
    setPicked(next)
  }
  const jumpTo = seasons.data === undefined ? null : jumpSeason(seasons.data, season)
  const goToFirstUnwatched = (): void => {
    if (jumpTo === null) return
    haptics.tap()
    if (jumpTo !== season) chooseSeason(jumpTo)
    else {
      const index = unwatchedRowIndex(rows)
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
  const holdSeason = (): void => setHeld((now) => now ?? shownOpening)
  const markSeasonNow = (watched: boolean): void => {
    if (seasonRow === undefined || episodes.data === undefined) return
    const list = episodes.data
    holdSeason()
    watchMenu.apply((w) => watchMenu.markEpisodes(list, w), watched)
  }
  const seasonActions =
    seasonRow === undefined ? [] : watchActions(seasonRow.watchedCount, seasonRow.episodeCount)
  const markEntry = (action: WatchAction): MediaMenuEntry => ({
    id: action,
    icon: action === 'watched' ? 'check' : 'eye-off',
    label: t(action === 'watched' ? 'media.watch.markWatched' : 'media.watch.markUnwatched'),
    onPress: () => markSeasonNow(action === 'watched'),
  })
  // An administrator's: the hub refuses everyone else, and for them there is no entry.
  const admin = useFilesAdmin()
  const [coverSeason, setCoverSeason] = useState<number | null>(null)
  const coverEntry = (seasonNumber: number): MediaMenuEntry => ({
    id: 'cover',
    icon: 'image',
    label: t('media.cover.menu'),
    onPress: () => setCoverSeason(seasonNumber),
  })
  const seasonSection = (): readonly MediaMenuSection[] =>
    seasonRow === undefined || episodes.data === undefined
      ? []
      : [
          {
            id: 'season',
            title: t(seasonLabelKey(seasonRow.seasonNumber), { number: seasonRow.seasonNumber }),
            entries: [
              ...seasonActions.map(markEntry),
              ...(admin ? [coverEntry(seasonRow.seasonNumber)] : []),
            ],
          },
        ]
  const filesMenu = useFilesMenu(seriesId)
  const openSeriesMenu = (): void =>
    watchMenu.open({
      title: detail?.title ?? '',
      actions: watchActions(seriesWatched, seriesTotal),
      actionsTitle: t('media.watch.wholeSeries'),
      extra: [...seasonSection(), ...filesMenu],
      run: async (watched) => {
        holdSeason()
        return singleOutcome(
          await watchMenu.holding(episodes.data ?? [], watched, () =>
            watchMenu.markItem(seriesId, watched),
          ),
        )
      },
      watchlist:
        detail === undefined || detail === null
          ? null
          : {
              itemId: seriesId,
              kind: 'series',
              on: detail.watchlisted === true,
            },
    })
  // The row's long press and its menu button open the same sheet; it follows the cached row.
  const [sheetId, setSheetId] = useState<string | null>(null)
  const openEpisodeSheet = (ep: MediaItemSummary): void => {
    haptics.tap()
    setSheetId(ep.id)
  }
  const sheetEpisode = episodes.data?.find((ep) => ep.id === sheetId) ?? null
  const markEpisode = (id: string, watched: boolean): void => {
    holdSeason()
    watchMenu.apply(async (w) => singleOutcome(await watchMenu.markItem(id, w)), watched)
  }
  const play = (target: MediaItemSummary): void => {
    haptics.tap()
    nav.open(playPath(target.id))
  }
  const onPlayRow = useLatest(play)
  const onMenuRow = useLatest(openEpisodeSheet)

  // The shell's inner bar draws Back and the menu; the hero already carries the title, so the bar is title-less and floats over the hero.
  const onMenu = useLatest(openSeriesMenu)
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
  // as the page, also where it says "not begun". Until that answers the list's is shown, and it
  // claims no playback; `null` is an answer (never begun), and then there is nothing to resume.
  const live = useTitleProgress(entry?.item.id ?? null)
  const resumeProgress = live.data !== undefined ? live.data : (entry?.item.progress ?? null)
  const resumes =
    entry !== null &&
    (live.data === undefined ? entry.resume : movieEntry(live.data, entry.item.durationMs).resume)
  const elsewhere =
    entry !== null && resumes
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
  // Where a TV starts is a recent answer about the position: the list's copy, or one that could not
  // be read again, may be old.
  const cast = useCastSheet({
    position:
      entry === null || live.current === undefined
        ? null
        : {
            itemId: entry.item.id,
            positionMs: movieEntry(live.current, entry.item.durationMs).positionMs,
          },
  })
  const onCast = useLatest((): void => {
    if (entry === null) return
    if (live.current === undefined) live.retry()
    cast.open({
      itemId: entry.item.id,
      title: `${detail?.title ?? ''} · ${episodeCode(entry.item)}`,
    })
  })
  const castable = cast.offered && entry !== null
  const castLabel = t('media.cast.playOn')
  const hasDetail = detail !== null
  const actions = useMemo(
    () =>
      hasDetail && !computer && castable
        ? [{ id: 'media-series-cast', icon: 'cast', label: castLabel, onPress: onCast }]
        : [],
    [hasDetail, computer, castable, castLabel, onCast],
  )
  useMediaHeader({ form: 'inner', overlay: true, actions })
  // The file the main button opens: a series has none of its own.
  const playable = useItem(entry?.item.id ?? null).data ?? null
  const facts = useTitleFacts(
    playable,
    computer
      ? { labelKey: 'media.info.creators', people: details.data?.creators ?? [] }
      : undefined,
  )

  if (item.isError || (item.isSuccess && detail === null)) {
    return (
      <View style={[styles.page, { backgroundColor: colors.background }]}>
        <MediaErrorState title={t('media.series.loadFailed')} onRetry={() => void item.refetch()} />
      </View>
    )
  }

  const seasonCount = seasons.data?.length ?? 0
  const metaParts = [
    detail?.year?.toString() ?? null,
    seasonCount > 0 ? t('media.series.seasonCount', { count: seasonCount }) : null,
  ].filter((p) => p !== null)
  const genres = details.data?.genres ?? []
  const hero = urls.resolve(detail?.fanartPath ?? detail?.posterPath ?? null)
  const seriesPoster = detail?.posterPath ?? null

  const title =
    detail === undefined ? (
      <>
        <MediaSkeletonText
          style={[styles.title, computer ? styles.titleWide : null]}
          width={TITLE_SHADOW}
        />
        <MediaSkeletonText style={styles.metaShadow} width={META_SHADOW} />
      </>
    ) : (
      <Text
        style={[styles.title, computer ? styles.titleWide : null, { color: colors.foreground }]}
        accessibilityRole="header"
      >
        {detail?.title}
      </Text>
    )
  const metaLine = (
    <MediaTitleMeta
      parts={metaParts}
      certification={details.data?.certification ?? null}
      after={
        computer && seriesTotal > 0
          ? [t('media.series.episodesWatched', { watched: seriesWatched, total: seriesTotal })]
          : []
      }
      genres={computer ? [] : genres}
    />
  )
  const overview =
    detail === undefined ? (
      <View>
        <MediaSkeletonText style={styles.overview} width="100%" />
        <MediaSkeletonText style={styles.overview} width="70%" />
      </View>
    ) : detail?.overview ? (
      <Text style={[styles.overview, { color: colors.foregroundMuted }]} numberOfLines={3}>
        {detail.overview}
        {!computer && overviewNeedsMore(detail.overview) ? (
          <Text style={{ color: colors.foreground }}>{` ${t('media.series.more')}`}</Text>
        ) : null}
      </Text>
    ) : null
  const banners = (
    <>
      {onTv !== null ? <MediaCastBanner session={onTv} /> : null}
      {elsewhere !== null && entry !== null ? (
        <MediaPausedOnCard paused={elsewhere} onContinue={() => play(entry.item)} />
      ) : null}
    </>
  )
  // Which episode the button plays is known once the episodes of the computed opening are: the
  // season being looked at says nothing of it.
  const actionsWait =
    entry === null && (seasons.isPending || (computedOpening !== null && openingEpisodes.isPending))
  const buttons = actionsWait ? (
    <MediaSkeleton
      testID="media-series-actions-pending"
      style={[styles.ctaShadow, computer ? styles.ctaShadowWide : null]}
    />
  ) : (
    <MediaSeriesActions
      computer={computer}
      playLabel={
        entry === null
          ? null
          : resumes
            ? t('media.series.resume', {
                code: episodeCode(entry.item),
                time: formatDuration(
                  resumeProgress === null ? 0 : remainingMs(resumeProgress, entry.item.durationMs),
                ),
              })
            : t('media.series.play', { code: episodeCode(entry.item) })
      }
      onPlay={() => entry !== null && play(entry.item)}
      // restarts the episode Resume would continue
      onFromStart={entry !== null && resumes ? () => nav.open(playPath(entry.item.id, 0)) : null}
      onCast={castable ? () => onCast() : null}
      onMenu={hasDetail ? () => onMenu() : null}
      watchlisted={detail !== undefined && detail !== null ? detail.watchlisted === true : null}
      onWatchlist={(next) => void setWatchlisted(seriesId, next)}
    />
  )
  const tracks = <MediaStartTracksRow detail={playable} />
  // Under the episodes: the seasons follow the buttons, as on the approved page.
  const people = (
    <View
      testID="media-series-people"
      style={[styles.body, computer ? { paddingLeft: size.left, paddingRight: size.right } : null]}
    >
      {detail !== undefined && detail !== null ? (
        <MediaBlockedFor itemId={seriesId} title={detail.title} />
      ) : null}
      {details.isPending ? (
        <MediaCastRowSkeleton />
      ) : (
        <MediaCastRow details={details.data} resolve={urls.resolve} headersFor={urls.headersFor} />
      )}
    </View>
  )
  const seasonPicker = (
    <MediaSeasonPicker
      seasons={choices}
      selected={announced === null ? season : announcedPick}
      computer={computer}
      seriesPoster={seriesPoster}
      onChoose={chooseSeason}
    />
  )
  const phoneHeader = (
    <>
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
          {title}
          {metaLine}
          {overview}
        </View>
      </Pressable>
      <View style={styles.body}>
        {banners}
        {buttons}
        <MediaFactsBox facts={facts} layout="rows" />
        {tracks}
        {seasonPicker}
        {announced === null ? null : <MediaAnnouncedSeason season={announced} />}
      </View>
      <View style={styles.episodes}>
        {seasonRow !== undefined && announced === null ? (
          <Text style={[styles.seasonTitle, { color: colors.foregroundMuted }]}>
            {t('media.series.seasonWatched', {
              number: seasonRow.seasonNumber,
              watched: seasonRow.watchedCount,
              total: seasonRow.episodeCount,
            })}
          </Text>
        ) : null}
      </View>
    </>
  )
  // The poster and the facts under it stand beside the head and the first rows, which leave them room.
  const wideHeader = (
    <>
      <MediaTitleBackdrop path={detail?.fanartPath ?? null} />
      <View style={[styles.aside, { width: posterWidth }]}>
        <MediaTitlePoster
          path={seriesPoster}
          width={posterWidth}
          label={t('media.series.info')}
          onPress={() => setInfoOpen(true)}
        />
        <MediaFactsBox facts={facts} layout="rows" />
      </View>
      <View style={[styles.wideHead, { paddingLeft: size.left, paddingRight: size.right }]}>
        {title}
        {metaLine}
        <MediaGenrePills genres={genres} />
        {banners}
        {buttons}
        {overview}
        {tracks}
        {seasonPicker}
        {announced === null ? null : <MediaAnnouncedSeason season={announced} />}
      </View>
    </>
  )
  const header = (
    <View onLayout={(e: LayoutChangeEvent) => setHeaderHeight(e.nativeEvent.layout.height)}>
      {computer ? wideHeader : phoneHeader}
    </View>
  )

  const empty = episodes.isError ? (
    <View style={styles.episodes}>
      <MediaErrorState
        title={t('media.series.episodesFailed')}
        onRetry={() => void episodes.refetch()}
      />
    </View>
  ) : announced !== null ? null : episodes.data === undefined || !lacking.settled ? (
    <EpisodeRowsSkeleton size={size} />
  ) : null

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      {/* scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area) */}
      <FlatList
        ref={listRef}
        testID="media-series-list"
        style={dock > 0 ? { marginBottom: dock } : undefined}
        data={rows}
        keyExtractor={(row) => row.key}
        getItemLayout={getItemLayout}
        onScrollToIndexFailed={({ index }) =>
          listRef.current?.scrollToOffset({
            offset: episodeItemLayout(index, headerHeight, size.height).offset,
            animated: true,
          })
        }
        initialNumToRender={12}
        windowSize={7}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={people}
        contentContainerStyle={{
          paddingBottom: insets.bottom + SPACING['3xl'] + (dock > 0 ? 0 : barSpace),
          ...(computer
            ? { minHeight: WIDE_TOP + posterWidth * POSTER_RATIO + WIDE_FACTS_SPACE }
            : {}),
        }}
        renderItem={({ item: row }) =>
          row.kind === 'absent' ? (
            <AbsentEpisodeRow
              absent={row.absent}
              thumb={urls.resolve(detail?.fanartPath ?? seriesPoster)}
              headersFor={urls.headersFor}
              size={size}
            />
          ) : (
            <EpisodeRow
              episode={row.episode}
              onPlay={onPlayRow}
              onMenu={onMenuRow}
              thumb={urls.resolve(episodeThumbPath(row.episode, detail))}
              headersFor={urls.headersFor}
              size={size}
              menuLabel={t('media.episode.open')}
            />
          )
        }
      />
      {jumpTo !== null && announced === null ? (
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
      <MediaEpisodeSheet
        episode={sheetEpisode}
        picture={
          sheetEpisode === null ? null : urls.resolve(episodeThumbPath(sheetEpisode, detail))
        }
        headersFor={urls.headersFor}
        onClose={() => setSheetId(null)}
        onPlay={play}
        onFromStart={(episode) => nav.open(playPath(episode.id, 0))}
        onMark={markEpisode}
      />
      <MediaSeriesInfoSheet
        info={
          infoOpen && detail !== undefined && detail !== null
            ? {
                title: detail.title,
                picture: hero,
                meta: [...metaParts, ...ratingAndRuntime(details.data, null)],
                overview: detail.overview ?? null,
                watched: seriesWatched,
                total: seriesTotal,
                facts: detailFacts(details.data),
              }
            : null
        }
        read={details}
        headersFor={urls.headersFor}
        onClose={() => setInfoOpen(false)}
      />
      {watchMenu.sheet}
      <MediaCoverSheet
        seriesId={seriesId}
        seasonNumber={coverSeason}
        onClose={() => setCoverSeason(null)}
      />
      {cast.sheet}
      <MediaCastBar exceptItemId={onTv?.itemId} />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  hero: { height: HERO_HEIGHT, justifyContent: 'flex-end' },
  heroText: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingBottom: SPACING.lg,
    gap: SPACING.md,
  },
  title: { fontSize: 26, fontWeight: TYPOGRAPHY.weight.bold },
  titleWide: { fontSize: WIDE_TITLE },
  aside: { position: 'absolute', top: WIDE_TOP, left: SPACING['3xl'], gap: SPACING.xl },
  wideHead: { paddingTop: WIDE_TOP, paddingBottom: SPACING.lg, gap: SPACING.xl },
  ctaShadow: { height: 48 },
  ctaShadowWide: { width: 200 },
  metaShadow: { fontSize: TYPOGRAPHY.size.md },
  body: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.lg,
    gap: SPACING.lg,
  },
  overview: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20 },
  fab: {
    position: 'absolute',
    right: SPACING.xl,
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  episodes: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.lg },
  seasonTitle: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
})
