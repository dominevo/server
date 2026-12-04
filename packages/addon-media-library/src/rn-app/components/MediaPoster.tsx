/**
 * MediaPoster — one picture of the media surface: a poster or a still, with an
 * optional watched-progress bar along its foot and an optional corner badge.
 * The data plane is authenticated, so the credential rides on the image source.
 */
import { authedSource, type MediaUrls } from '../media-urls.js'
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Image } from 'expo-image'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'

export interface MediaPosterProps {
  readonly uri: string | null
  readonly headersFor: MediaUrls['headersFor']
  readonly width: number
  readonly height: number
  /** 0..1; omitted draws no bar. */
  readonly progress?: number
  /** A short label in the top-left corner ("New"). */
  readonly badge?: string
  /** A short label in the bottom-right corner ("16m left"). */
  readonly caption?: string
  /** Accessible name of a check badge over the picture's top-right corner (the item is watched). */
  readonly watchedLabel?: string
  /** Draws a play button over the picture that calls this (resume). */
  readonly onPlay?: () => void
  /** Accessible name of the play button; required with `onPlay`. */
  readonly playLabel?: string
}

const PLAY_SIZE = 44
const WATCHED_ICON = 14

export const MediaPoster = React.memo(function MediaPoster({
  uri,
  headersFor,
  width,
  height,
  progress,
  badge,
  caption,
  watchedLabel,
  onPlay,
  playLabel,
}: MediaPosterProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View
      style={[
        styles.box,
        { width, height, backgroundColor: colors.surface, borderColor: colors.borderSubtle },
      ]}
    >
      {uri !== null ? (
        <Image
          source={authedSource(uri, headersFor)}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={120}
          recyclingKey={uri}
        />
      ) : null}
      {badge !== undefined ? (
        <View style={[styles.badge, { backgroundColor: colors.primary }]}>
          <Text style={[styles.badgeText, { color: colors.primaryForeground }]}>{badge}</Text>
        </View>
      ) : null}
      {watchedLabel !== undefined ? (
        <View
          accessible
          accessibilityLabel={watchedLabel}
          style={[styles.watched, { backgroundColor: colors.success }]}
        >
          <Icon name="check" size={WATCHED_ICON} color={colors.primaryForeground} />
        </View>
      ) : null}
      {caption !== undefined ? (
        <View style={[styles.caption, { backgroundColor: colors.mediaBlack }]}>
          <Text style={[styles.captionText, { color: colors.onPicture }]}>{caption}</Text>
        </View>
      ) : null}
      {onPlay !== undefined ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={playLabel}
          hitSlop={SPACING.md}
          onPress={onPlay}
          style={[styles.play, { backgroundColor: colors.mediaBlack }]}
        >
          <Icon name="play" size={18} color={colors.onPicture} />
        </Pressable>
      ) : null}
      {progress !== undefined && progress > 0 ? (
        <View style={[styles.track, { backgroundColor: colors.border }]}>
          <View
            style={{
              height: 4,
              width: `${Math.round(progress * 100)}%`,
              backgroundColor: colors.primary,
            }}
          />
        </View>
      ) : null}
    </View>
  )
})

const styles = StyleSheet.create({
  box: { borderRadius: RADIUS.xl, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  badge: {
    position: 'absolute',
    top: SPACING.md,
    left: SPACING.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.sm,
  },
  watched: {
    position: 'absolute',
    top: SPACING.md,
    right: SPACING.md,
    width: 22,
    height: 22,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold },
  caption: {
    position: 'absolute',
    right: SPACING.md,
    bottom: SPACING.lg,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.sm,
    opacity: 0.85,
  },
  captionText: { fontSize: TYPOGRAPHY.size.sm },
  play: {
    position: 'absolute',
    left: SPACING.md,
    bottom: SPACING.lg,
    width: PLAY_SIZE,
    height: PLAY_SIZE,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.85,
  },
  track: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4 },
})
