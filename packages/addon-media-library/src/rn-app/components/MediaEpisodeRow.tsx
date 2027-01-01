/**
 * MediaEpisodeRow — one fixed row of an episode list: the still, the name, what is left or watched,
 * two lines of plot and the row's menu; and its sibling for an episode the library does not have,
 * which is dimmed, says why, and does nothing.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import type { MediaAbsentEpisode } from '@dominevo/types'
import { airLabel } from '../media-absent.js'
import { cardMenuProps } from '../media-card-menu.js'
import { useMarkPending } from '../media-mark-pending.js'
import type { MediaItemSummary, MediaSummaryRow } from '../media-model.js'
import { episodeCode, formatDuration, progressFraction, remainingMs } from '../media-progress.js'
import { PHONE_EPISODE_ROW, type EpisodeRowSize } from '../media-series.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import type { MediaUrls } from '../media-urls.js'
import { episodeOverlay } from '../media-watched.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import { MediaPoster } from './MediaPoster.js'
import { MediaSkeleton, MediaSkeletonText, fillCount, skeletonKeys } from './MediaSkeleton.js'

const DIMMED = 0.5

interface EpisodeRowProps {
  readonly episode: MediaSummaryRow
  readonly thumb: string | null
  readonly headersFor: MediaUrls['headersFor']
  /** The publish date of an album video, shown first in the meta line; an episode has none. */
  readonly date?: string | null
  readonly size?: EpisodeRowSize
  /** The name of what the row's menu opens (an episode's details; a video's options). */
  readonly menuLabel?: string
  /** The one that is playing: named in the accent, and said to be playing. */
  readonly playing?: boolean
  /** Off where the row is one of a short list: the name and the meta line only. */
  readonly plot?: boolean
  /** Where the season is already named above the list: "3. Title" on up to two lines, not the code. */
  readonly numbered?: boolean
  readonly onPlay: (episode: MediaItemSummary) => void
  /** Absent: the row has no menu. */
  readonly onMenu?: ((episode: MediaItemSummary) => void) | undefined
}

export const EpisodeRow = React.memo(function EpisodeRow({
  episode,
  thumb,
  headersFor,
  date = null,
  size = PHONE_EPISODE_ROW,
  menuLabel,
  playing = false,
  plot = true,
  numbered = false,
  onPlay,
  onMenu,
}: EpisodeRowProps): React.JSX.Element {
  const marking = useMarkPending(episode.id)
  const t = useMediaT()
  const { colors } = useKitTheme()
  const progress = episode.progress
  const watched = progress?.watched === true
  const fraction = progressFraction(progress, episode.durationMs)
  const overlay = episodeOverlay(episode, fraction)
  const parts: string[] = []
  if (playing) parts.push(t('media.player.queuePlaying'))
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
    <View
      style={{ height: size.height, paddingLeft: size.left, paddingRight: size.right }}
      testID={`media-episode-${episode.id}`}
    >
      <View style={[styles.row, { borderBottomColor: colors.borderSubtle }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !episode.playable }}
          disabled={!episode.playable}
          style={[styles.rowMain, { opacity: episode.playable ? 1 : DIMMED }]}
          onPress={() => onPlay(episode)}
          {...(onMenu === undefined
            ? {}
            : cardMenuProps(() => onMenu(episode), menuLabel ?? t('media.common.options')))}
        >
          <MediaPoster
            uri={thumb}
            headersFor={headersFor}
            width={size.thumb.width}
            height={size.thumb.height}
            {...(overlay.kind === 'progress' ? { progress: overlay.fraction } : {})}
            {...(overlay.kind === 'watched' ? { watchedLabel: t('media.series.watched') } : {})}
            {...(marking ? { busyLabel: t('media.watch.marking') } : {})}
          />
          <View style={styles.rowText}>
            <Text
              style={[styles.rowTitle, { color: playing ? colors.primary : colors.foreground }]}
              numberOfLines={numbered ? 2 : 1}
            >
              {episode.episodeNumber === null
                ? episode.title
                : numbered
                  ? `${String(episode.episodeNumber)}. ${episode.title}`
                  : `${episodeCode(episode)} · ${episode.title}`}
            </Text>
            <Text style={[styles.rowMeta, { color: colors.foregroundMuted }]} numberOfLines={1}>
              {parts.join(' · ')}
            </Text>
            {plot &&
            episode.overview !== undefined &&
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
        {onMenu === undefined ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={menuLabel ?? t('media.watch.episodeMenu')}
            hitSlop={SPACING.sm}
            style={styles.menuButton}
            onPress={() => onMenu(episode)}
          >
            <Icon name="ellipsis" size={20} color={colors.foregroundMuted} />
          </Pressable>
        )}
      </View>
    </View>
  )
})

export interface AbsentEpisodeRowProps {
  readonly absent: MediaAbsentEpisode
  /** The series' own picture: an episode without a file has no still. */
  readonly thumb: string | null
  readonly headersFor: MediaUrls['headersFor']
  readonly size?: EpisodeRowSize
}

export const AbsentEpisodeRow = React.memo(function AbsentEpisodeRow({
  absent,
  thumb,
  headersFor,
  size = PHONE_EPISODE_ROW,
}: AbsentEpisodeRowProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const language = useMediaLanguage()
  const code = episodeCode(absent)
  const missing = absent.state === 'missing'
  const airs = airLabel(absent.airDate, Date.now(), language)
  const when = airs.today
    ? t('media.series.airsToday')
    : t('media.series.airs', { date: airs.date })
  const title = absent.title ?? ''
  // read aloud: an episode nobody named yet is its number alone
  const episode = title === '' ? code : `${code}, ${title}`
  return (
    <View
      style={{ height: size.height, paddingLeft: size.left, paddingRight: size.right }}
      accessible
      accessibilityLabel={
        missing
          ? t('media.series.missingLabel', { episode })
          : t('media.series.upcomingLabel', { episode, when })
      }
      testID={`media-episode-absent-${absent.seasonNumber}-${absent.episodeNumber}`}
    >
      <View style={[styles.row, { borderBottomColor: colors.borderSubtle }]}>
        <View style={styles.rowMain}>
          <View style={styles.dimmed}>
            <MediaPoster
              uri={thumb}
              headersFor={headersFor}
              width={size.thumb.width}
              height={size.thumb.height}
            />
          </View>
          <View style={styles.rowText}>
            <Text style={[styles.rowTitle, { color: colors.foregroundMuted }]} numberOfLines={1}>
              {title === '' ? code : `${code} · ${title}`}
            </Text>
            <View
              style={[
                styles.state,
                { borderColor: missing ? colors.warning : colors.foregroundMuted },
              ]}
            >
              <Text
                style={[
                  styles.stateText,
                  { color: missing ? colors.warning : colors.foregroundMuted },
                ]}
              >
                {missing ? t('media.series.missing') : when}
              </Text>
            </View>
          </View>
        </View>
      </View>
    </View>
  )
})

/** The rows of a list on its way, down to the foot of the page. */
export function EpisodeRowsSkeleton({
  size = PHONE_EPISODE_ROW,
}: {
  readonly size?: EpisodeRowSize
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const { height } = useWindowDimensions()
  return (
    <View testID="media-episodes-pending">
      {skeletonKeys(fillCount(height / 2, size.height)).map((row) => (
        <View
          key={row}
          style={{ height: size.height, paddingLeft: size.left, paddingRight: size.right }}
        >
          <View style={[styles.row, { borderBottomColor: colors.borderSubtle }]}>
            <View style={styles.rowMain}>
              <MediaSkeleton style={size.thumb} />
              <View style={styles.rowText}>
                <MediaSkeletonText style={styles.rowTitle} width="60%" />
                <MediaSkeletonText style={styles.rowMeta} width="35%" />
              </View>
            </View>
          </View>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  dimmed: { opacity: DIMMED },
  rowText: { flex: 1, gap: SPACING.sm },
  rowTitle: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  rowMeta: { fontSize: TYPOGRAPHY.size.sm },
  rowOverview: { fontSize: TYPOGRAPHY.size.sm },
  state: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
  },
  stateText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.medium },
  menuButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
})
