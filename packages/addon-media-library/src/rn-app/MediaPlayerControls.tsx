/**
 * MediaPlayerControls — the pieces the player draws over the picture besides
 * its top bar and seek row: the row of action buttons, the back / play / forward trio, the unlock
 * button of the locked screen, and the brief hints for a double-tap seek and a volume swipe.
 */
import React, { useEffect, useState } from 'react'
import { SKIP_GLYPH } from './media-skip-glyph.js'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import type { SeekDirection } from './media-player-gestures.js'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'

const HIT = 44
/** The unlock button and the hints fade after this long. */
const HINT_MS = 900
const UNLOCK_VISIBLE_MS = 3_000

/** One button of the player's rows: a glyph or a short word, drawn in the accent while `active`. */
export interface PlayerAction {
  readonly id: string
  /** The spoken name. */
  readonly label: string
  readonly icon?: string
  /** A short word drawn in place of a glyph (`1.5×`, `Aa`). */
  readonly text?: string
  /** Under the seek bar of a touch screen: the name shown, and what is chosen now. */
  readonly caption?: string
  readonly value?: string
  readonly active?: boolean
  readonly onPress: () => void
}

export interface PlayerActionButtonProps {
  readonly action: PlayerAction
}

export function PlayerActionButton({ action }: PlayerActionButtonProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const ink = action.active === true ? colors.primary : colors.onPicture
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityState={{ selected: action.active === true }}
      onPress={action.onPress}
      style={styles.hit}
      testID={`media-player-${action.id}`}
    >
      {action.icon !== undefined ? <Icon name={action.icon} size={22} color={ink} /> : null}
      {action.text !== undefined ? (
        <Text style={[styles.label, TABULAR, { color: ink }]}>{action.text}</Text>
      ) : null}
    </Pressable>
  )
}

export interface PlayerActionsProps {
  readonly actions: readonly PlayerAction[]
  /**
   * A wide window (a computer): the transport and the volume sit at the left of this row and the
   * actions at its right. Absent on a phone, where the row is centred.
   */
  readonly leading?: React.ReactNode
}

/** The bottom row of the player. */
export function PlayerActions({ actions, leading }: PlayerActionsProps): React.JSX.Element {
  return (
    <View style={leading === undefined ? styles.row : styles.wideRow} testID="media-player-actions">
      {leading === undefined ? null : <View style={styles.group}>{leading}</View>}
      <View style={leading === undefined ? styles.row : styles.group}>
        {actions.map((action) => (
          <PlayerActionButton key={action.id} action={action} />
        ))}
      </View>
    </View>
  )
}

export interface PlayerTransportProps {
  readonly playing: boolean
  readonly onBack: () => void
  readonly onToggle: () => void
  readonly onForward: () => void
  /** `row` is the compact form of a computer's bottom row; the default is the big centre trio. */
  readonly form?: 'centre' | 'row'
}

/** Back 10 s, play / pause, forward 10 s. */
export function PlayerTransport({
  playing,
  onBack,
  onToggle,
  onForward,
  form = 'centre',
}: PlayerTransportProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const row = form === 'row'
  const glyph = row ? SKIP_GLYPH.row : SKIP_GLYPH.centre
  const skip = (label: string, icon: string, onPress: () => void): React.JSX.Element => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={row ? styles.hit : styles.skip}
      onPress={onPress}
    >
      <Icon name={icon} size={glyph.icon} color={colors.onPicture} />
      <Text style={[row ? styles.skipTextRow : styles.skipText, { color: colors.onPicture }]}>
        10
      </Text>
    </Pressable>
  )
  const toggle = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={playing ? t('media.player.pause') : t('media.player.play')}
      style={
        row
          ? styles.hit
          : [styles.playPause, { backgroundColor: withAlpha(colors.onPicture, 0.18) }]
      }
      onPress={onToggle}
      testID="media-player-toggle"
    >
      <Icon name={playing ? 'pause' : 'play'} size={row ? 24 : 30} color={colors.onPicture} />
    </Pressable>
  )
  const back = skip(t('media.player.back10'), 'rotate-ccw', onBack)
  const forward = skip(t('media.player.forward10'), 'rotate-cw', onForward)
  if (row) {
    return (
      <>
        {toggle}
        {back}
        {forward}
      </>
    )
  }
  return (
    <View style={styles.centre} pointerEvents="box-none">
      {back}
      {toggle}
      {forward}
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
  /** The safe-area inset at the right, which the bar stays clear of. */
  readonly insetRight: number
}

export function VolumeHint({ level, insetRight }: VolumeHintProps): React.JSX.Element | null {
  const { colors } = useKitTheme()
  if (level === null) return null
  return (
    <View
      pointerEvents="none"
      testID="media-player-volume"
      style={[
        styles.volume,
        {
          right: Math.max(insetRight, SPACING.xl),
          backgroundColor: withAlpha(colors.mediaBlack, 0.55),
        },
      ]}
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
  wideRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  group: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  label: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.bold },
  centre: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING['3xl'],
  },
  skip: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  // the digits sit low in the circle, clear of the arrowhead
  skipText: {
    position: 'absolute',
    fontSize: SKIP_GLYPH.centre.digits,
    fontWeight: TYPOGRAPHY.weight.bold,
    transform: [{ translateY: SKIP_GLYPH.centre.drop }],
  },
  skipTextRow: {
    position: 'absolute',
    fontSize: SKIP_GLYPH.row.digits,
    fontWeight: TYPOGRAPHY.weight.bold,
    transform: [{ translateY: SKIP_GLYPH.row.drop }],
  },
  playPause: {
    width: 72,
    height: 72,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
