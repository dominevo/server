/**
 * MediaPlayerBars — the two bars of the player overlay: the top bar (back,
 * titles, DIRECT badge, tracks, picture in picture) and the seek bar with the
 * elapsed and remaining clocks.
 */
import React, { useRef } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { formatClock } from './media-progress.js'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'

const HIT = 44

export interface PlayerTopBarProps {
  readonly paddingTop: number
  readonly paddingHorizontal: number
  readonly title: string
  readonly subtitle: string
  /** Height of the file's video stream, for the DIRECT badge; null when unknown. */
  readonly height: number | null
  readonly pip: boolean
  readonly onClose: () => void
  readonly onTracks: () => void
  readonly onPip: () => void
}

export function PlayerTopBar({
  paddingTop,
  paddingHorizontal,
  title,
  subtitle,
  height,
  pip,
  onClose,
  onTracks,
  onPip,
}: PlayerTopBarProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <View style={[styles.top, { paddingTop, paddingHorizontal }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('media.player.close')}
        onPress={onClose}
        style={styles.hit}
      >
        <Icon name="chevron-left" size={22} color={colors.onPicture} />
      </Pressable>
      <View style={styles.titles}>
        <Text style={[styles.title, { color: colors.onPicture }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle.length > 0 ? (
          <Text style={[styles.subtitle, { color: colors.onPicture }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <View style={[styles.badge, { borderColor: colors.onPicture }]}>
        <Text style={[styles.badgeText, { color: colors.onPicture }]}>
          {height !== null ? t('media.player.directHeight', { height }) : t('media.player.direct')}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('media.player.tracks')}
        onPress={onTracks}
        style={styles.hit}
      >
        <Icon name="captions" size={22} color={colors.onPicture} />
      </Pressable>
      {!pip ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('media.player.pip')}
          onPress={onPip}
          style={styles.hit}
        >
          <Icon name="picture-in-picture-2" size={22} color={colors.onPicture} />
        </Pressable>
      )}
    </View>
  )
}

export interface PlayerSeekBarProps {
  readonly positionMs: number
  readonly durationMs: number
  readonly onSeek: (ms: number) => void
}

export function PlayerSeekBar({
  positionMs,
  durationMs,
  onSeek,
}: PlayerSeekBarProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const trackWidth = useRef(0)
  const fraction = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0
  return (
    <View style={styles.seekRow}>
      <Text style={[styles.clock, TABULAR, { color: colors.onPicture }]}>
        {formatClock(positionMs)}
      </Text>
      <Pressable
        accessibilityRole="adjustable"
        accessibilityLabel={t('media.player.seek')}
        style={styles.trackHit}
        onPress={(e) => {
          if (durationMs <= 0) return
          if (trackWidth.current > 0)
            onSeek(Math.round((e.nativeEvent.locationX / trackWidth.current) * durationMs))
        }}
        onLayout={(e) => {
          trackWidth.current = e.nativeEvent.layout.width
        }}
      >
        <View style={[styles.track, { backgroundColor: withAlpha(colors.onPicture, 0.25) }]}>
          <View
            style={{
              height: 4,
              width: `${Math.round(fraction * 100)}%`,
              backgroundColor: colors.primary,
              borderRadius: RADIUS.sm,
            }}
          />
        </View>
      </Pressable>
      <Text
        style={[styles.clockRight, TABULAR, { color: colors.onPicture }]}
      >{`-${formatClock(Math.max(0, durationMs - positionMs))}`}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  hit: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  top: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  titles: { flex: 1 },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.medium },
  subtitle: { fontSize: TYPOGRAPHY.size.sm, opacity: 0.8 },
  badge: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    opacity: 0.85,
  },
  badgeText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold },
  seekRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  clock: { width: 52, fontSize: TYPOGRAPHY.size.sm },
  clockRight: { width: 60, fontSize: TYPOGRAPHY.size.sm, textAlign: 'right' },
  trackHit: { flex: 1, height: HIT, justifyContent: 'center' },
  track: { height: 4, borderRadius: RADIUS.sm, overflow: 'hidden' },
})
