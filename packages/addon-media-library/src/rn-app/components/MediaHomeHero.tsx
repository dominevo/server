/**
 * MediaHomeHero — the title at the top of a computer's home: the one being watched, else the last
 * added, with its picture fading into the card and the buttons of its own page. An episode speaks
 * for its series. A series added last has no episode to start: its button opens the page.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { useKitTheme } from '@dominevo/viewer-kit'
import { pausedElsewhere } from '../media-continuity.js'
import type { HomeHero } from '../media-home.js'
import { useMediaFrame } from '../media-frame.js'
import {
  episodeCode,
  formatClock,
  formatDuration,
  movieEntry,
  remainingMs,
} from '../media-progress.js'
import { openPath, playPath } from '../media-routes.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY, withAlpha } from '../media-tokens.js'
import { useAuthedSource } from '../use-authed-source.js'
import { useCastSheet } from '../use-cast-sheet.js'
import { useItem, useItemDetails, useMediaUrls } from '../use-media.js'
import { useMediaNav } from '../use-media-nav.js'
import { useMediaT } from '../use-media-t.js'
import { usePlaybackDeviceId } from '../use-playback-device.js'
import { useTitleProgress } from '../use-title-progress.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaPausedOnCard } from './MediaPausedOnCard.js'
import { MediaPrimaryButton } from './MediaPrimaryButton.js'
import { MediaSkeleton } from './MediaSkeleton.js'
import { MediaTitleMeta } from './MediaTitleMeta.js'

const HEIGHT = 336
const TEXT_WIDTH = 520
/** The words never take more of the card than this: past it they would lie on the picture. */
const TEXT_SHARE = 0.6
const TITLE_SIZE = 34

export function MediaHomeHero({ hero }: { readonly hero: HomeHero }): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const urls = useMediaUrls()
  const { contentWidth } = useMediaFrame()
  const { play, item } = hero
  const detail = useItem(hero.titleId).data ?? null
  const details = useItemDetails(hero.titleId).data
  // Asked for every title the hero can play: one that was not begun here may have been elsewhere.
  const live = useTitleProgress(play?.id ?? null)
  const thisDeviceId = usePlaybackDeviceId()
  const picture = useAuthedSource(
    urls.resolve(detail?.fanartPath ?? detail?.posterPath ?? item.posterPath ?? null),
    urls.headersFor,
  )

  const episode = play?.kind === 'episode' ? play : null
  const durationMs = play?.durationMs ?? null
  // The row's own copy until the title's position answers; `null` is an answer (nothing to resume).
  const progress = hero.begun && live.data !== undefined ? live.data : (play?.progress ?? null)
  const entry = movieEntry(hero.begun ? progress : null, durationMs)
  // Where the TV starts: the last answer about the saved position - not zero while there is none.
  const cast = useCastSheet({
    position:
      play === null || live.data === undefined
        ? null
        : { itemId: play.id, positionMs: movieEntry(live.data, durationMs).positionMs },
  })
  const elsewhere = pausedElsewhere({
    progress,
    resumeMs: entry.resume ? entry.positionMs : 0,
    thisDeviceId,
    onTv: false,
    fresh: live.fresh,
  })
  // An episode's own name is not its series': until the series answers the title is not said.
  const title = detail?.title ?? (episode === null ? item.title : '')
  const parts = [
    detail?.year?.toString() ?? null,
    episode === null && durationMs !== null ? formatDuration(durationMs) : null,
  ].filter((part) => part !== null)
  const code = episode === null ? null : episodeCode(episode)
  const playLabel =
    code === null
      ? entry.resume
        ? t('media.movie.resume', { time: formatClock(entry.positionMs) })
        : t('media.movie.play')
      : entry.resume && progress !== null
        ? t('media.series.resume', {
            code,
            time: formatDuration(remainingMs(progress, durationMs)),
          })
        : t('media.series.play', { code })

  return (
    <View
      testID="media-home-hero"
      style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
    >
      {picture !== null ? (
        <View style={styles.picture} pointerEvents="none">
          <Image
            source={picture}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          <LinearGradient
            colors={[colors.surface, withAlpha(colors.surface, 0)]}
            start={FADE_FROM}
            end={FADE_TO}
            style={StyleSheet.absoluteFill}
          />
        </View>
      ) : null}
      <View style={[styles.body, { maxWidth: contentWidth * TEXT_SHARE }]}>
        <Text style={[styles.label, { color: colors.primary }]}>
          {t(hero.reason === 'watching' ? 'media.home.watching' : 'media.home.latest')}
        </Text>
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: colors.foreground }]}
          numberOfLines={2}
        >
          {title}
        </Text>
        <MediaTitleMeta
          parts={parts}
          certification={details?.certification ?? null}
          genres={details?.genres ?? []}
        />
        {episode !== null ? (
          <Text style={[styles.text, { color: colors.foreground }]} numberOfLines={1}>
            {`${code} · ${episode.title}`}
          </Text>
        ) : null}
        {detail?.overview ? (
          <Text
            style={[styles.text, styles.plot, { color: colors.foregroundMuted }]}
            numberOfLines={2}
          >
            {detail.overview}
          </Text>
        ) : null}
        <View style={styles.buttons}>
          {play === null ? (
            <MediaPrimaryButton
              icon="chevron-right"
              label={t('media.home.open')}
              testID="media-hero-open"
              onPress={() => nav.open(openPath(item))}
            />
          ) : (
            <MediaPrimaryButton
              icon="play"
              label={playLabel}
              testID="media-hero-play"
              onPress={() => nav.open(playPath(play.id))}
            />
          )}
          {play !== null && entry.resume ? (
            <MediaOutlineButton
              icon="rotate-ccw"
              label={t('media.movie.fromStart')}
              testID="media-hero-start"
              onPress={() => nav.open(playPath(play.id, 0))}
            />
          ) : null}
          {play !== null && cast.offered ? (
            <MediaOutlineButton
              icon="cast"
              label={t('media.cast.playOn')}
              testID="media-hero-cast"
              onPress={() => {
                if (live.failed) live.retry()
                cast.open({
                  itemId: play.id,
                  title: code === null ? title : `${title} · ${code}`,
                })
              }}
            />
          ) : null}
        </View>
        {elsewhere !== null && play !== null ? (
          <View style={styles.plot}>
            <MediaPausedOnCard paused={elsewhere} onContinue={() => nav.open(playPath(play.id))} />
          </View>
        ) : null}
      </View>
      {cast.sheet}
    </View>
  )
}

/** The card while it is not known which title it is about. */
export function MediaHomeHeroSkeleton(): React.JSX.Element {
  return <MediaSkeleton testID="media-home-hero-pending" style={styles.shadow} />
}

const FADE_FROM = { x: 0, y: 0 } as const
const FADE_TO = { x: 1, y: 0 } as const

const styles = StyleSheet.create({
  card: {
    minHeight: HEIGHT,
    marginHorizontal: SCREEN_GUTTER,
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: RADIUS.xl,
    overflow: 'hidden',
  },
  shadow: { height: HEIGHT, marginHorizontal: SCREEN_GUTTER },
  picture: { position: 'absolute', top: 0, right: 0, bottom: 0, width: '62%' },
  body: { marginHorizontal: SPACING['3xl'], paddingVertical: SPACING['2xl'], gap: SPACING.lg },
  label: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold },
  title: { fontSize: TITLE_SIZE, fontWeight: TYPOGRAPHY.weight.bold },
  text: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20 },
  plot: { maxWidth: TEXT_WIDTH },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
