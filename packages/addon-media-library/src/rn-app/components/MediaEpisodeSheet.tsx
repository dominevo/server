/**
 * MediaEpisodeSheet — everything known about one episode, and what can be done with it: the
 * picture, the whole description, who made it, what the file holds and where the person stands.
 * It opens with what the row already knows and fills in the rest; a read that failed is said, and
 * a fact nobody knows has no line. Every action closes it, so it never stands over the player.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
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
import { SPACING } from '../media-tokens.js'
import type { MediaUrls } from '../media-urls.js'
import { episodeOverlay, watchActions } from '../media-watched.js'
import { useItem, useItemDetails, useMediaLanguage } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import { MediaDetailBody, MediaDetailSheet } from './MediaDetailSheet.js'
import type { MediaFact } from './MediaFactsBox.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaPrimaryButton } from './MediaPrimaryButton.js'

export interface MediaEpisodeSheetProps {
  /** `null` closes the sheet. */
  readonly episode: MediaSummaryRow | null
  readonly picture: string | null
  readonly headersFor: MediaUrls['headersFor']
  readonly onClose: () => void
  /** Absent where the episode is already playing: the sheet then only tells. */
  readonly onPlay?: ((episode: MediaSummaryRow) => void) | undefined
  readonly onFromStart?: ((episode: MediaSummaryRow) => void) | undefined
  readonly onMark?: ((itemId: string, watched: boolean) => void) | undefined
}

export function MediaEpisodeSheet({
  episode,
  ...props
}: MediaEpisodeSheetProps): React.JSX.Element {
  return (
    <MediaDetailSheet
      visible={episode !== null}
      onClose={props.onClose}
      testID="media-episode-sheet"
    >
      {episode === null ? null : <EpisodeBody episode={episode} {...props} />}
    </MediaDetailSheet>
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
  const actions = (
    <>
      {episode.playable && onPlay !== undefined ? (
        <MediaPrimaryButton
          icon="play"
          label={t(resumes ? 'media.episode.resume' : 'media.movie.play')}
          testID="media-episode-play"
          onPress={then(() => onPlay?.(episode))}
        />
      ) : null}
      <View style={styles.actions}>
        {episode.playable && resumes && onFromStart !== undefined ? (
          <MediaOutlineButton
            icon="rotate-ccw"
            label={t('media.movie.fromStart')}
            testID="media-episode-from-start"
            onPress={then(() => onFromStart?.(episode))}
          />
        ) : null}
        {(onMark === undefined ? [] : watchActions(watched ? 1 : 0, 1)).map((action) => (
          <MediaOutlineButton
            key={action}
            icon={action === 'watched' ? 'check' : 'eye-off'}
            label={t(
              action === 'watched' ? 'media.watch.markWatched' : 'media.watch.markUnwatched',
            )}
            busy={marking}
            testID={`media-episode-mark-${action}`}
            onPress={then(() => onMark?.(episode.id, action === 'watched'))}
          />
        ))}
      </View>
    </>
  )

  return (
    <MediaDetailBody
      heading={episode.episodeNumber === null ? '' : episodeCode(episode)}
      onClose={onClose}
      picture={{
        uri: picture,
        headersFor,
        ...(overlay.kind === 'progress' ? { progress: overlay.fraction } : {}),
        ...(overlay.kind === 'watched' ? { watchedLabel: t('media.series.watched') } : {}),
        ...(marking ? { busyLabel: t('media.watch.marking') } : {}),
      }}
      title={episode.title}
      meta={meta}
      actions={actions}
      overview={overview}
      failed={
        failed
          ? {
              testID: 'media-episode-sheet-failed',
              message: t('media.episode.readFailed'),
              onRetry: retry,
            }
          : null
      }
      boxes={[
        { testID: 'media-episode-credits', facts: credits },
        { testID: 'media-episode-file', facts: file },
      ]}
      pending={item.isPending || details.isPending}
    />
  )
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
