/**
 * MediaMovieScreen — a movie: its picture and facts, one button that plays or
 * resumes, the overview and how far it was watched. The sibling of the series
 * page, with the same hero, button and watched menu.
 */
import { MediaErrorState } from './MediaErrorState.js'
import { authedSource } from './media-urls.js'
import { useIsFocused } from '@react-navigation/native'
import React, { useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { useBottomInset } from './media-bottom-inset.js'
import { formatClock, formatDuration, movieEntry, progressFraction } from './media-progress.js'
import { playPath } from './media-routes.js'
import { singleOutcome, watchActions } from './media-watched.js'
import { MediaBlockedFor } from './components/MediaBlockedFor.js'
import { MediaCastBanner } from './components/MediaCastBanner.js'
import { MediaPausedOnCard } from './components/MediaPausedOnCard.js'
import { pausedElsewhere } from './media-continuity.js'
import { useTitleProgress } from './use-title-progress.js'
import { usePlaybackDeviceId } from './use-playback-device.js'
import { MediaCastRow } from './components/MediaCastRow.js'
import { MediaCastBar } from './MediaCastBar.js'
import { useCastSheet } from './use-cast-sheet.js'
import { useActiveCast } from './use-media-cast.js'
import { useMediaDevice } from './use-media-device.js'
import { MediaSeriesInfoSheet } from './components/MediaSeriesInfoSheet.js'
import { MediaOutlineButton } from './components/MediaOutlineButton.js'
import { MediaWatchlistButton } from './components/MediaWatchlistButton.js'
import { canWatchlist, detailFacts } from './media-watchlist.js'
import { useWatchMenu } from './use-watch-menu.js'
import { useItem, useItemDetails, useMediaUrls, useSetWatchlisted } from './use-media.js'
import { Icon, SkeletonBox, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { useLatest } from './use-latest.js'
import { useMediaT } from './use-media-t.js'
import { useMediaHeader, useMediaNav } from './use-media-nav.js'

const HERO_HEIGHT = 260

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
  const cast = useCastSheet()
  // A computer has the room for "Play on" and the menu beside Play; a phone keeps them in the bar.
  const { computer } = useMediaDevice()
  // Under the player or the remote this page does not keep asking the hub what plays.
  const playing = useActiveCast(useIsFocused())
  const onTv = playing !== null && playing.itemId === movieId ? playing : null
  const thisDeviceId = usePlaybackDeviceId()

  const detail = item.data
  const progress = saved.data ?? null
  const durationMs = detail?.durationMs ?? null
  const entry = movieEntry(progress, durationMs)
  // Left on another device of this person: the page says where; while it runs on a TV that banner speaks.
  const elsewhere = pausedElsewhere({
    progress,
    resumeMs: entry.resume ? entry.positionMs : 0,
    thisDeviceId,
    onTv: onTv !== null,
    fresh: saved.fresh,
  })
  const watched = progress?.watched === true
  const fraction = progressFraction(progress, durationMs)
  const play = (): void => {
    haptics.tap()
    nav.open(playPath(movieId))
  }
  const openMenu = (): void =>
    watchMenu.open({
      title: detail?.title ?? '',
      actions: watchActions(watched ? 1 : 0, 1),
      run: async (next) => singleOutcome(await watchMenu.markItem(movieId, next)),
      watchlist:
        detail === undefined || detail === null || !canWatchlist(detail.kind)
          ? null
          : { itemId: movieId, kind: 'movie', on: detail.watchlisted === true },
    })

  // The shell's inner bar draws Back and the menu; the hero already carries the title, so the bar is title-less and floats over the hero.
  const onMenu = useLatest(openMenu)
  const onCast = useLatest((): void =>
    cast.open({
      itemId: movieId,
      title: detail?.title ?? '',
      // Where the TV starts: the saved position once it answered - not zero while it has not.
      positionMs: saved.isSuccess ? (entry.resume ? entry.positionMs : 0) : null,
    }),
  )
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

  if (item.isError || (item.isSuccess && detail === null)) {
    return (
      <View style={[styles.page, { backgroundColor: colors.background }]}>
        <MediaErrorState title={t('media.movie.loadFailed')} onRetry={() => void item.refetch()} />
      </View>
    )
  }

  const watchlistable = detail !== undefined && detail !== null && canWatchlist(detail.kind)
  // "From the beginning" sits beside Resume, on a row it shares with My list.
  const resumable =
    detail !== undefined && detail !== null && detail.playable && !saved.isPending && entry.resume
  const meta = [
    detail?.year ?? null,
    durationMs !== null ? formatDuration(durationMs) : null,
    watched ? t('media.movie.watched') : null,
  ]
    .filter((p) => p !== null)
    .join(' · ')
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

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      {/* scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area) */}
      <ScrollView contentContainerStyle={{ paddingBottom: bottomInset }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('media.movie.info')}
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
          </View>
        </Pressable>

        <View style={styles.body}>
          {onTv !== null ? <MediaCastBanner session={onTv} /> : null}
          {elsewhere !== null ? (
            <MediaPausedOnCard paused={elsewhere} onContinue={() => nav.open(playPath(movieId))} />
          ) : null}
          <View style={computer ? styles.ctaRowWide : styles.ctaRow}>
            {detail !== undefined && detail !== null ? (
              detail.playable && saved.isPending ? null : detail.playable ? (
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
              ) : (
                <Text style={[styles.meta, { color: colors.foregroundMuted }]}>
                  {t('media.movie.unavailable')}
                </Text>
              )
            ) : null}
            {detail === undefined || (detail !== null && saved.isPending) ? (
              <SkeletonBox style={styles.cta} />
            ) : null}
            {computer && resumable ? fromStartButton : null}
            {computer && castable ? (
              <MediaOutlineButton
                icon="cast"
                label={castLabel}
                testID="media-movie-cast-button"
                onPress={() => onCast()}
              />
            ) : null}
            {(computer || !resumable) && watchlistable ? watchlistButton(false) : null}
            {computer && hasDetail ? (
              <MediaOutlineButton
                icon="ellipsis"
                label={menuLabel}
                iconOnly
                testID="media-movie-menu-button"
                onPress={() => onMenu()}
              />
            ) : null}
          </View>
          {resumable && !computer ? (
            <View style={styles.ctaRow}>
              {fromStartButton}
              {watchlistable ? watchlistButton(true) : null}
            </View>
          ) : null}
          {fraction > 0 && !watched ? (
            <View style={[styles.track, { backgroundColor: colors.border }]}>
              <View
                style={[
                  styles.fill,
                  { backgroundColor: colors.primary, width: `${Math.round(fraction * 100)}%` },
                ]}
              />
            </View>
          ) : null}
          {detail?.overview ? (
            <Text style={[styles.overview, { color: colors.foregroundMuted }]}>
              {detail.overview}
            </Text>
          ) : null}
          {detail !== undefined && detail !== null ? (
            <MediaBlockedFor itemId={movieId} title={detail.title} />
          ) : null}
          <MediaCastRow
            details={details.data}
            resolve={urls.resolve}
            headersFor={urls.headersFor}
          />
        </View>
      </ScrollView>
      <MediaSeriesInfoSheet
        heading={t('media.movie.info')}
        info={
          infoOpen && detail !== undefined && detail !== null
            ? {
                title: detail.title,
                meta,
                overview: detail.overview ?? null,
                watched: 0,
                total: 0,
                facts: detailFacts(details.data),
              }
            : null
        }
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
  titleSkeleton: { height: 30, width: 220 },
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
  ctaMain: { flex: 1 },
  ctaMainWide: { paddingHorizontal: SPACING['3xl'] },
  ctaText: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  track: { height: 4, borderRadius: RADIUS.pill, overflow: 'hidden' },
  fill: { height: 4 },
  overview: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20 },
})
