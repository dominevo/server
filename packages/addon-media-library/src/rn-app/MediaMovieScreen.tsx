/**
 * MediaMovieScreen — a movie: its picture and facts, one button that plays or
 * resumes, the overview and how far it was watched. The sibling of the series
 * page, with the same hero, button and watched menu. On a computer the poster stands on the left
 * and everything else on the right.
 */
import { MediaErrorState } from './MediaErrorState.js'
import { authedSource } from './media-urls.js'
import { useIsFocused } from '@react-navigation/native'
import React, { useMemo, useState } from 'react'
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { useBottomInset } from './media-bottom-inset.js'
import { formatClock, formatDuration, movieEntry, progressFraction } from './media-progress.js'
import { playPath } from './media-routes.js'
import { singleOutcome, watchActions } from './media-watched.js'
import { MediaMovieCollection } from './components/MediaMovieCollection.js'
import { MediaFactsBox, MediaFactsBoxSkeleton } from './components/MediaFactsBox.js'
import { MediaSameGenre } from './components/MediaSameGenre.js'
import { MediaStartTracksRow } from './components/MediaStartTracksRow.js'
import {
  MediaTitleBackdrop,
  MediaTitlePoster,
  TITLE_POSTER_WIDTH,
  titlePosterWidth,
} from './components/MediaTitleBackdrop.js'
import { MediaGenrePills, MediaTitleMeta } from './components/MediaTitleMeta.js'
import { useMediaFrame } from './media-frame.js'
import { useMediaNotice } from './use-media-notice.js'
import { useTitleFacts } from './use-title-facts.js'
import { MediaBlockedFor } from './components/MediaBlockedFor.js'
import { MediaCastBanner } from './components/MediaCastBanner.js'
import { MediaPausedOnCard } from './components/MediaPausedOnCard.js'
import { pausedElsewhere } from './media-continuity.js'
import { useTitleProgress } from './use-title-progress.js'
import { usePlaybackDeviceId } from './use-playback-device.js'
import { MediaSkeleton, MediaSkeletonText, skeletonKeys } from './components/MediaSkeleton.js'
import { MediaCastRow, MediaCastRowSkeleton } from './components/MediaCastRow.js'
import { MediaCastBar } from './MediaCastBar.js'
import { useCastSheet } from './use-cast-sheet.js'
import { useActiveCast } from './use-media-cast.js'
import { useMediaDevice } from './use-media-device.js'
import { MediaSeriesInfoSheet } from './components/MediaSeriesInfoSheet.js'
import { MediaOutlineButton } from './components/MediaOutlineButton.js'
import { MediaWatchlistButton } from './components/MediaWatchlistButton.js'
import { canWatchlist, detailFacts, ratingAndRuntime } from './media-watchlist.js'
import { useWatchMenu } from './use-watch-menu.js'
import { useFilesMenu } from './use-files-menu.js'
import { useItem, useItemDetails, useMediaUrls, useSetWatchlisted } from './use-media.js'
import { Icon, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { useLatest } from './use-latest.js'
import { useMediaT } from './use-media-t.js'
import { useMediaHeader, useMediaNav } from './use-media-nav.js'

const HERO_HEIGHT = 200
const TITLE_WIDE = 34
const TRACK_WIDE = 440
/** Under the shell's bar, which floats over the page. */
const WIDE_TOP = 72
/** A line of text longer than this is hard to follow. */
const WIDE_BODY = 860
const TITLE_SHADOW = 220
const META_SHADOW = 160
/** The whole lines of an overview on its way, before its last short one. */
const OVERVIEW_SHADOW = 4

export interface MediaMovieScreenProps {
  readonly movieId: string
}

export function MediaMovieScreen({ movieId }: MediaMovieScreenProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const bottomInset = useBottomInset(SPACING['3xl'])
  const urls = useMediaUrls()
  const item = useItem(movieId)
  // re-read while this page is looked at: where another device is changes under it
  const saved = useTitleProgress(movieId)
  const watchMenu = useWatchMenu()
  const details = useItemDetails(movieId)
  const setWatchlisted = useSetWatchlisted()
  const [infoOpen, setInfoOpen] = useState(false)
  // A computer has the room for "Play on" and the menu beside Play; a phone keeps them in the bar.
  const { computer } = useMediaDevice()
  // Under the player or the remote this page does not keep asking the hub what plays.
  const playing = useActiveCast(useIsFocused())
  const onTv = playing !== null && playing.itemId === movieId ? playing : null
  const thisDeviceId = usePlaybackDeviceId()

  const detail = item.data
  // `null` is an answer (never begun); `undefined` is not known, and is never drawn as "Play".
  const positionKnown = saved.data !== undefined
  const progress = saved.data ?? null
  const durationMs = detail?.durationMs ?? null
  const entry = movieEntry(progress, durationMs)
  // Where the TV starts: a recent answer about the saved position - not zero, nor an old one.
  const cast = useCastSheet({
    position:
      saved.current !== undefined ? { itemId: movieId, positionMs: entry.positionMs } : null,
  })
  // Left on another device of this person: the page says where; while it runs on a TV that banner speaks.
  const elsewhere = pausedElsewhere({
    progress,
    resumeMs: entry.resume ? entry.positionMs : 0,
    thisDeviceId,
    onTv: onTv !== null,
    fresh: saved.fresh,
  })
  // the item carries the mark too: it speaks while the position itself is not known
  const watched = (positionKnown ? progress : (detail?.progress ?? null))?.watched === true
  const fraction = progressFraction(progress, durationMs)
  const play = (): void => {
    haptics.tap()
    nav.open(playPath(movieId))
  }
  const filesMenu = useFilesMenu(detail?.kind === 'movie' ? movieId : null)
  const openMenu = (): void =>
    watchMenu.open({
      title: detail?.title ?? '',
      actions: watchActions(watched ? 1 : 0, 1),
      extra: filesMenu,
      run: async (next) => singleOutcome(await watchMenu.markItem(movieId, next)),
      watchlist:
        detail === undefined || detail === null || !canWatchlist(detail.kind)
          ? null
          : { itemId: movieId, kind: 'movie', on: detail.watchlisted === true },
    })

  // The shell's inner bar draws Back and the menu; the hero already carries the title, so the bar is title-less and floats over the hero.
  const onMenu = useLatest(openMenu)
  const onCast = useLatest((): void => {
    if (saved.current === undefined) saved.retry()
    cast.open({ itemId: movieId, title: detail?.title ?? '' })
  })
  const castable = cast.offered && detail !== undefined && detail !== null && detail.playable
  const castLabel = t('media.cast.playOn')
  const hasDetail = detail !== undefined && detail !== null
  const menuLabel = t('media.movie.menu')
  const actions = useMemo(
    () =>
      hasDetail && !computer
        ? [
            ...(castable
              ? [{ id: 'media-movie-cast', icon: 'cast', label: castLabel, onPress: onCast }]
              : []),
            { id: 'media-movie-menu', icon: 'more', label: menuLabel, onPress: onMenu },
          ]
        : [],
    [hasDetail, computer, castable, castLabel, menuLabel, onMenu, onCast],
  )
  useMediaHeader({ form: 'inner', overlay: true, actions })
  const notice = useMediaNotice()
  const { contentWidth } = useMediaFrame()
  const facts = useTitleFacts(
    detail,
    computer
      ? { labelKey: 'media.info.directors', people: details.data?.directors ?? [] }
      : undefined,
  )

  if (item.isError || (item.isSuccess && detail === null)) {
    return (
      <View style={[styles.page, { backgroundColor: colors.background }]}>
        <MediaErrorState title={t('media.movie.loadFailed')} onRetry={() => void item.refetch()} />
      </View>
    )
  }

  const watchlistable = detail !== undefined && detail !== null && canWatchlist(detail.kind)
  // "From the beginning" sits beside Resume, on a row it shares with My list.
  const canPlay = detail !== undefined && detail !== null && detail.playable
  const resumable = canPlay && entry.resume
  // The hub could not say where the film was left: ask again in Play's place, or start over on purpose.
  const positionFailed = canPlay && saved.failed
  const startsOver = resumable || positionFailed
  const metaParts = [
    detail?.year?.toString() ?? null,
    durationMs !== null ? formatDuration(durationMs) : null,
    watched ? t('media.movie.watched') : null,
  ].filter((p) => p !== null)
  // Offered while the film is still to begin; the link is the source's, opened outside the app.
  const trailerUrl = hasDetail && !resumable && positionKnown ? details.data?.trailerUrl : null
  const trailerButton =
    typeof trailerUrl === 'string' ? (
      <MediaOutlineButton
        icon="external-link"
        label={t('media.movie.trailer')}
        grow={!computer}
        testID="media-trailer"
        onPress={() => {
          Linking.openURL(trailerUrl).catch(() => notice({ title: t('media.movie.trailerFailed') }))
        }}
      />
    ) : null
  const fromStartButton = (
    <MediaOutlineButton
      icon="rotate-ccw"
      label={t('media.movie.fromStart')}
      grow={!computer}
      testID="media-from-start"
      onPress={() => nav.open(playPath(movieId, 0))}
    />
  )
  const watchlistButton = (grow: boolean): React.JSX.Element => (
    <MediaWatchlistButton
      grow={grow}
      on={detail?.watchlisted === true}
      onToggle={(next) => void setWatchlisted(movieId, next)}
    />
  )
  const hero = urls.resolve(detail?.fanartPath ?? detail?.posterPath ?? null)
  const genres = details.data?.genres ?? []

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
      genres={computer ? [] : genres}
    />
  )
  const banners = (
    <>
      {onTv !== null ? <MediaCastBanner session={onTv} /> : null}
      {elsewhere !== null ? (
        <MediaPausedOnCard paused={elsewhere} onContinue={() => nav.open(playPath(movieId))} />
      ) : null}
    </>
  )
  const playButton = !hasDetail ? (
    <MediaSkeleton style={[styles.ctaShadow, computer ? null : styles.ctaMain]} />
  ) : !detail.playable ? (
    <Text style={[styles.meta, { color: colors.foregroundMuted }]}>
      {t('media.movie.unavailable')}
    </Text>
  ) : positionFailed ? (
    <MediaOutlineButton
      icon="rotate-cw"
      label={t('media.common.retry')}
      grow={!computer}
      testID="media-position-retry"
      onPress={saved.retry}
    />
  ) : !positionKnown ? (
    <MediaSkeleton style={[styles.ctaShadow, computer ? null : styles.ctaMain]} />
  ) : (
    <Pressable
      accessibilityRole="button"
      style={[
        styles.cta,
        computer ? styles.ctaMainWide : styles.ctaMain,
        { backgroundColor: colors.primary },
      ]}
      onPress={play}
    >
      <Icon name="play" size={18} color={colors.primaryForeground} />
      <Text style={[styles.ctaText, { color: colors.primaryForeground }]}>
        {entry.resume
          ? t('media.movie.resume', { time: formatClock(entry.positionMs) })
          : t('media.movie.play')}
      </Text>
    </Pressable>
  )
  const track = positionFailed ? (
    <Text style={[styles.meta, { color: colors.foregroundMuted }]} testID="media-position-unknown">
      {t('media.progress.unknown')}
    </Text>
  ) : fraction > 0 && !watched ? (
    <View
      style={[styles.track, computer ? styles.trackWide : null, { backgroundColor: colors.border }]}
    >
      <View
        style={[
          styles.fill,
          { backgroundColor: colors.primary, width: `${Math.round(fraction * 100)}%` },
        ]}
      />
    </View>
  ) : null
  const factsBox = (layout: 'rows' | 'columns'): React.JSX.Element =>
    detail === undefined ? (
      <MediaFactsBoxSkeleton layout={layout} />
    ) : (
      <MediaFactsBox facts={facts} layout={layout} />
    )
  const overview =
    detail === undefined ? (
      <View>
        {skeletonKeys(OVERVIEW_SHADOW).map((line) => (
          <MediaSkeletonText key={line} style={styles.overview} width="100%" />
        ))}
        <MediaSkeletonText style={styles.overview} width="70%" />
      </View>
    ) : detail?.overview ? (
      <Text style={[styles.overview, { color: colors.foregroundMuted }]}>{detail.overview}</Text>
    ) : null
  const rest = (
    <>
      {hasDetail ? <MediaMovieCollection itemId={movieId} /> : null}
      {hasDetail ? <MediaBlockedFor itemId={movieId} title={detail.title} /> : null}
      {details.isPending ? (
        <MediaCastRowSkeleton />
      ) : (
        <MediaCastRow details={details.data} resolve={urls.resolve} headersFor={urls.headersFor} />
      )}
    </>
  )

  const phonePage = (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('media.movie.info')}
        disabled={!hasDetail}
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
        </View>
      </Pressable>
      <View style={styles.body}>
        {banners}
        <View style={styles.ctaRow}>
          {playButton}
          {!startsOver && trailerButton === null && watchlistable ? watchlistButton(false) : null}
        </View>
        {track}
        {startsOver || trailerButton !== null ? (
          <View style={styles.ctaRow}>
            {startsOver ? fromStartButton : null}
            {watchlistable ? watchlistButton(true) : null}
            {trailerButton}
          </View>
        ) : null}
        {factsBox('rows')}
        <MediaStartTracksRow detail={detail ?? null} />
        {overview}
        {rest}
      </View>
    </>
  )

  const widePage = (
    <>
      <MediaTitleBackdrop path={detail?.fanartPath ?? null} />
      <View style={styles.wide}>
        <MediaTitlePoster
          path={detail?.posterPath ?? null}
          width={titlePosterWidth(contentWidth, TITLE_POSTER_WIDTH)}
          label={t('media.movie.info')}
          onPress={() => setInfoOpen(true)}
        />
        <View style={styles.wideBody}>
          {title}
          {metaLine}
          <MediaGenrePills genres={genres} />
          {banners}
          <View style={styles.ctaRowWide}>
            {playButton}
            {startsOver ? fromStartButton : null}
            {castable ? (
              <MediaOutlineButton
                icon="cast"
                label={castLabel}
                testID="media-movie-cast-button"
                onPress={() => onCast()}
              />
            ) : null}
            {watchlistable ? watchlistButton(false) : null}
            {trailerButton}
            {hasDetail ? (
              <MediaOutlineButton
                icon="ellipsis"
                label={menuLabel}
                iconOnly
                testID="media-movie-menu-button"
                onPress={() => onMenu()}
              />
            ) : null}
          </View>
          {track}
          {factsBox('columns')}
          <MediaStartTracksRow detail={detail ?? null} />
          {overview}
          {rest}
          <MediaSameGenre itemId={movieId} genre={genres[0] ?? null} />
        </View>
      </View>
    </>
  )

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      {/* scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area) */}
      <ScrollView contentContainerStyle={{ paddingBottom: bottomInset }}>
        {computer ? widePage : phonePage}
      </ScrollView>
      <MediaSeriesInfoSheet
        heading={t('media.movie.info')}
        info={
          infoOpen && hasDetail
            ? {
                title: detail.title,
                picture: hero,
                meta: [
                  ...(detail.year === undefined || detail.year === null
                    ? []
                    : [detail.year.toString()]),
                  ...ratingAndRuntime(details.data, durationMs),
                  ...(watched ? [t('media.movie.watched')] : []),
                ],
                overview: detail.overview ?? null,
                watched: 0,
                total: 0,
                facts: detailFacts(details.data),
              }
            : null
        }
        read={details}
        headersFor={urls.headersFor}
        onClose={() => setInfoOpen(false)}
      />
      {watchMenu.sheet}
      {cast.sheet}
      <MediaCastBar exceptItemId={movieId} />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  hero: { height: HERO_HEIGHT, justifyContent: 'flex-end' },
  heroText: { paddingHorizontal: SCREEN_GUTTER, paddingBottom: SPACING.lg, gap: SPACING.md },
  title: { fontSize: 26, fontWeight: TYPOGRAPHY.weight.bold },
  titleWide: { fontSize: TITLE_WIDE },
  metaShadow: { fontSize: TYPOGRAPHY.size.md },
  meta: { fontSize: 13 },
  body: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.lg, gap: SPACING.lg },
  cta: {
    height: 48,
    borderRadius: RADIUS.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
  },
  ctaRow: { flexDirection: 'row', gap: SPACING.md },
  ctaRowWide: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  ctaShadow: { width: 200, height: 48 },
  ctaMain: { flex: 1 },
  ctaMainWide: { paddingHorizontal: SPACING['3xl'] },
  ctaText: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  track: { height: 4, borderRadius: RADIUS.pill, overflow: 'hidden' },
  trackWide: { maxWidth: TRACK_WIDE },
  fill: { height: 4 },
  wide: {
    flexDirection: 'row',
    gap: SPACING['3xl'],
    paddingHorizontal: SPACING['3xl'],
    paddingTop: WIDE_TOP,
  },
  wideBody: { flex: 1, maxWidth: WIDE_BODY, gap: SPACING.xl },
  overview: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20 },
})
