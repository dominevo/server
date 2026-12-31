/**
 * MediaEpisodeSheet — everything known about one episode, and what can be done with it: the
 * picture, the whole description, who made it, what the file holds and where the person stands.
 * It opens with what the row already knows and fills in the rest; a read that failed is said, and
 * a fact nobody knows has no line. Every action closes it, so it never stands over the player.
 */
import React from 'react'
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { episodeFileFacts } from '../media-file-facts.js'
import { useMarkPending } from '../media-mark-pending.js'
import type { MediaSummaryRow } from '../media-model.js'
import {
  episodeCode,
  formatDuration,
  movieEntry,
  progressFraction,
  remainingMs,
} from '../media-progress.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import type { MediaUrls } from '../media-urls.js'
import { episodeOverlay, watchActions } from '../media-watched.js'
import { useItem, useItemDetails, useMediaLanguage } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import { MediaFactsBox, MediaFactsBoxSkeleton, type MediaFact } from './MediaFactsBox.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaPoster } from './MediaPoster.js'
import { MediaPrimaryButton } from './MediaPrimaryButton.js'

/** The widest the picture grows, and its shape. */
const PICTURE_MAX = 480
const PICTURE_RATIO = 9 / 16

export interface MediaEpisodeSheetProps {
  /** `null` closes the sheet. */
  readonly episode: MediaSummaryRow | null
  readonly picture: string | null
  readonly headersFor: MediaUrls['headersFor']
  readonly onClose: () => void
  readonly onPlay: (episode: MediaSummaryRow) => void
  readonly onFromStart: (episode: MediaSummaryRow) => void
  readonly onMark: (itemId: string, watched: boolean) => void
}

export function MediaEpisodeSheet({
  episode,
  ...props
}: MediaEpisodeSheetProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  return (
    <SheetModal
      visible={episode !== null}
      onClose={props.onClose}
      testID="media-episode-sheet"
      sheetStyle={[
        styles.sheet,
        {
          backgroundColor: colors.backgroundElevated,
          maxHeight: height - insets.top - SPACING.xl,
          paddingBottom: insets.bottom + SPACING.lg,
        },
      ]}
    >
      {episode === null ? null : <EpisodeBody episode={episode} {...props} />}
    </SheetModal>
  )
}

type EpisodeBodyProps = Omit<MediaEpisodeSheetProps, 'episode'> & {
  readonly episode: MediaSummaryRow
}

function EpisodeBody({
  episode,
  picture,
  headersFor,
  onClose,
  onPlay,
  onFromStart,
  onMark,
}: EpisodeBodyProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const { colors } = useKitTheme()
  const { width } = useWindowDimensions()
  const item = useItem(episode.id)
  const details = useItemDetails(episode.id)
  const marking = useMarkPending(episode.id)
  const progress = episode.progress
  const watched = progress?.watched === true
  const fraction = progressFraction(progress, episode.durationMs)
  const overlay = episodeOverlay(episode, fraction)
  const resumes = movieEntry(progress, episode.durationMs).resume
  const overview = item.data?.overview ?? episode.overview ?? null

  const runtimeMinutes = details.data?.runtimeMinutes ?? null
  const runtimeMs = episode.durationMs ?? (runtimeMinutes === null ? null : runtimeMinutes * 60_000)
  const meta = [
    runtimeMs === null ? null : formatDuration(runtimeMs),
    details.data?.certification ?? null,
    !episode.playable
      ? t('media.series.unavailable')
      : watched
        ? t('media.series.watched')
        : progress !== null && fraction > 0
          ? t('media.series.left', {
              time: formatDuration(remainingMs(progress, episode.durationMs)),
            })
          : null,
  ].filter((part) => part !== null)

  const named = (label: string, people: readonly { readonly name: string }[]): MediaFact[] =>
    people.length === 0 ? [] : [{ label, value: people.map((p) => p.name).join(', ') }]
  const guests = (details.data?.guestStars ?? []).map((guest) => ({
    name: guest.character ? `${guest.name} (${guest.character})` : guest.name,
  }))
  const credits: readonly MediaFact[] = [
    ...named(t('media.info.directors'), details.data?.directors ?? []),
    ...named(t('media.info.writers'), details.data?.writers ?? []),
    ...named(t('media.cast.guests'), guests),
  ]
  const file: readonly MediaFact[] = episodeFileFacts(item.data, locale, {
    unnamed: (count) => t('media.facts.unnamed', { count }),
    none: t('media.facts.none'),
  }).map(({ key, value }) => ({ label: t(`media.facts.${key}`), value }))

  const failed = item.isError || details.isError
  const retry = (): void => {
    if (item.isError) void item.refetch()
    if (details.isError) void details.refetch()
  }
  const then = (act: () => void) => (): void => {
    onClose()
    act()
  }
  const pictureWidth = Math.min(width - SPACING.xl * 2, PICTURE_MAX)

  return (
    <>
      {/* the header's line is short: the whole name is in the body, where it may wrap */}
      <SheetHeader
        title={episode.episodeNumber === null ? '' : episodeCode(episode)}
        onClose={onClose}
      />
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        <View style={styles.picture}>
          <MediaPoster
            uri={picture}
            headersFor={headersFor}
            width={pictureWidth}
            height={Math.round(pictureWidth * PICTURE_RATIO)}
            {...(overlay.kind === 'progress' ? { progress: overlay.fraction } : {})}
            {...(overlay.kind === 'watched' ? { watchedLabel: t('media.series.watched') } : {})}
            {...(marking ? { busyLabel: t('media.watch.marking') } : {})}
          />
        </View>
        <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
          {episode.title}
        </Text>
        {meta.length > 0 ? (
          <Text style={[styles.meta, { color: colors.foregroundMuted }]}>{meta.join(' · ')}</Text>
        ) : null}
        {episode.playable ? (
          <MediaPrimaryButton
            icon="play"
            label={t(resumes ? 'media.episode.resume' : 'media.movie.play')}
            testID="media-episode-play"
            onPress={then(() => onPlay(episode))}
          />
        ) : null}
        <View style={styles.actions}>
          {episode.playable && resumes ? (
            <MediaOutlineButton
              icon="rotate-ccw"
              label={t('media.movie.fromStart')}
              testID="media-episode-from-start"
              onPress={then(() => onFromStart(episode))}
            />
          ) : null}
          {watchActions(watched ? 1 : 0, 1).map((action) => (
            <MediaOutlineButton
              key={action}
              icon={action === 'watched' ? 'check' : 'eye-off'}
              label={t(
                action === 'watched' ? 'media.watch.markWatched' : 'media.watch.markUnwatched',
              )}
              busy={marking}
              testID={`media-episode-mark-${action}`}
              onPress={then(() => onMark(episode.id, action === 'watched'))}
            />
          ))}
        </View>
        {overview !== null && overview.length > 0 ? (
          <Text style={[styles.overview, { color: colors.foreground }]}>{overview}</Text>
        ) : null}
        {failed ? (
          <View style={styles.failed} testID="media-episode-sheet-failed">
            <Text style={[styles.meta, { color: colors.danger }]}>
              {t('media.episode.readFailed')}
            </Text>
            <MediaOutlineButton label={t('media.common.retry')} compact onPress={retry} />
          </View>
        ) : null}
        <MediaFactsBox facts={credits} layout="rows" testID="media-episode-credits" />
        <MediaFactsBox facts={file} layout="rows" testID="media-episode-file" />
        {item.isPending || details.isPending ? <MediaFactsBoxSkeleton layout="rows" /> : null}
      </ScrollView>
    </>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
    paddingHorizontal: SPACING.xl,
  },
  scroll: { flexShrink: 1 },
  body: { gap: SPACING.lg, paddingTop: SPACING.md },
  picture: { alignItems: 'center' },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  meta: { fontSize: TYPOGRAPHY.size.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  failed: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACING.md },
  overview: { fontSize: TYPOGRAPHY.size.md, lineHeight: 22 },
})
