/**
 * MediaPlayerControls — the pieces the player draws over the picture besides
 * its top bar and seek row: the bottom row of icon buttons (speed, lock, subtitles, chapters, next episode), the unlock button of the locked screen, and the brief
 * hints for a double-tap seek and a volume swipe.
 */
import React, { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import type { SeekDirection } from './media-player-gestures.js'
import { speedLabel } from './media-tracks.js'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'

const HIT = 44
/** The unlock button and the hints fade after this long. */
const HINT_MS = 900
const UNLOCK_VISIBLE_MS = 3_000

export interface PlayerActionsProps {
  readonly speed: number
  readonly onSpeed: () => void
  readonly onLock: () => void
  /** Offered where the player can style subtitles; omitted elsewhere. */
  readonly onSubtitleStyle?: (() => void) | undefined
  /** Offered only for an episode with a next one. */
  readonly onNext?: (() => void) | undefined
  /** Offered only when the file has chapters. */
  readonly onChapters?: (() => void) | undefined
}

export function PlayerActions({
  speed,
  onSpeed,
  onLock,
  onSubtitleStyle,
  onNext,
  onChapters,
}: PlayerActionsProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const label = (text: string): React.JSX.Element => (
    <Text style={[styles.label, { color: colors.onPicture }]}>{text}</Text>
  )
  return (
    <View style={styles.row} testID="media-player-actions">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('media.player.speed')}
        onPress={onSpeed}
        style={styles.hit}
      >
        {label(speedLabel(speed))}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('media.player.lock')}
        onPress={onLock}
        style={styles.hit}
      >
        <Icon name="lock" size={22} color={colors.onPicture} />
      </Pressable>
      {onSubtitleStyle === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('media.player.subtitleStyle')}
          onPress={onSubtitleStyle}
          style={styles.hit}
        >
          {label('Aa')}
        </Pressable>
      )}
      {onChapters === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('media.player.chapters')}
          onPress={onChapters}
          style={styles.hit}
        >
          <Icon name="list" size={22} color={colors.onPicture} />
        </Pressable>
      )}
      {onNext === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('media.player.next')}
          onPress={onNext}
          style={styles.hit}
        >
          <Icon name="skip-forward" size={22} color={colors.onPicture} />
        </Pressable>
      )}
    </View>
  )
}

export interface UnlockLayerProps {
  readonly top: number
  readonly onUnlock: () => void
}

/**
 * The locked screen: nothing but this layer. A tap shows the unlock button for a
 * moment; every other touch is swallowed.
 */
export function UnlockLayer({ top, onUnlock }: UnlockLayerProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!shown) return
    const timer = setTimeout(() => setShown(false), UNLOCK_VISIBLE_MS)
    return () => clearTimeout(timer)
  }, [shown])
  return (
    <Pressable
      style={StyleSheet.absoluteFill}
      onPress={() => setShown(true)}
      testID="media-player-locked"
      accessibilityLabel={t('media.player.locked')}
    >
      {shown ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('media.player.unlock')}
          onPress={onUnlock}
          style={[styles.unlock, { top, backgroundColor: withAlpha(colors.mediaBlack, 0.7) }]}
        >
          <Icon name="lock-open" size={22} color={colors.onPicture} />
          <Text style={[styles.unlockText, { color: colors.onPicture }]}>
            {t('media.player.unlock')}
          </Text>
        </Pressable>
      ) : null}
    </Pressable>
  )
}

export interface SeekHintProps {
  readonly hint: {
    readonly direction: SeekDirection
    readonly at: number
  } | null
}

/** "-10 s" / "+10 s" on the side that was double-tapped, gone after a moment. */
export function SeekHint({ hint }: SeekHintProps): React.JSX.Element | null {
  const { colors } = useKitTheme()
  const [visibleAt, setVisibleAt] = useState<number | null>(null)
  useEffect(() => {
    if (hint === null) return
    setVisibleAt(hint.at)
    const timer = setTimeout(() => setVisibleAt(null), HINT_MS)
    return () => clearTimeout(timer)
  }, [hint])
  if (hint === null || visibleAt === null) return null
  const forward = hint.direction === 1
  const glyph = forward ? 'rotate-cw' : 'rotate-ccw'
  return (
    <View
      pointerEvents="none"
      style={[
        styles.seekHint,
        forward ? styles.seekRight : styles.seekLeft,
        { backgroundColor: withAlpha(colors.mediaBlack, 0.55) },
      ]}
    >
      <Icon name={glyph} size={28} color={colors.onPicture} />
      <Text style={[styles.hintText, TABULAR, { color: colors.onPicture }]}>
        {forward ? '+10' : '-10'}
      </Text>
    </View>
  )
}

export interface VolumeHintProps {
  /** 0..1 while a swipe is showing, else null. */
  readonly level: number | null
}

export function VolumeHint({ level }: VolumeHintProps): React.JSX.Element | null {
  const { colors } = useKitTheme()
  if (level === null) return null
  return (
    <View
      pointerEvents="none"
      style={[styles.volume, { backgroundColor: withAlpha(colors.mediaBlack, 0.55) }]}
    >
      <Icon name="volume-2" size={20} color={colors.onPicture} />
      <View style={[styles.volumeTrack, { backgroundColor: withAlpha(colors.onPicture, 0.25) }]}>
        <View
          style={[
            styles.volumeFill,
            {
              height: `${Math.round(level * 100)}%`,
              backgroundColor: colors.onPicture,
            },
          ]}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING['3xl'],
  },
  hit: {
    minWidth: HIT,
    height: HIT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.bold },
  unlock: {
    position: 'absolute',
    alignSelf: 'center',
    height: HIT,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  unlockText: {
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  seekHint: {
    position: 'absolute',
    top: '40%',
    width: 72,
    height: 72,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seekLeft: { left: '12%' },
  seekRight: { right: '12%' },
  hintText: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.bold,
  },
  volume: {
    position: 'absolute',
    right: SPACING.xl,
    top: '30%',
    height: '40%',
    width: 40,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: SPACING.md,
  },
  volumeTrack: {
    flex: 1,
    width: 4,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    marginTop: SPACING.md,
  },
  volumeFill: { width: 4 },
})
