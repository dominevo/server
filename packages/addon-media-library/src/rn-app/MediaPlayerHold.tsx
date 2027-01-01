/**
 * MediaPlayerHold — what a held finger shows on its side of the picture: the way, how much, what
 * holding does and, when the title has them, the thumbnail of the place reached.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { holdSeconds } from './media-player-gestures.js'
import { SPACING, TABULAR, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { PlayerScrubPreview } from './MediaPlayerScrub.js'
import type { PlayerHold } from './use-player-hold.js'
import type { TrickplayData } from './use-trickplay.js'
import { useMediaT } from './use-media-t.js'

const SHADE = 0.75

export interface MediaPlayerHoldProps {
  readonly hold: PlayerHold | null
  readonly trickplay: TrickplayData | null
}

export function MediaPlayerHold({
  hold,
  trickplay,
}: MediaPlayerHoldProps): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  if (hold === null) return null
  const forward = hold.direction === 1
  const seconds = holdSeconds(hold.startMs, hold.targetMs)
  const clear = withAlpha(colors.mediaBlack, 0)
  const dark = withAlpha(colors.mediaBlack, SHADE)
  const ink = { color: colors.onPicture }
  return (
    <View
      pointerEvents="none"
      testID="media-player-hold"
      style={[styles.side, forward ? styles.right : styles.left]}
    >
      <LinearGradient
        colors={forward ? [clear, dark] : [dark, clear]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
      <Icon name={forward ? 'fast-forward' : 'rewind'} size={28} color={colors.onPicture} />
      <Text style={[styles.amount, TABULAR, ink]}>
        {`${forward ? '+' : '-'}${String(Math.abs(seconds))} s`}
      </Text>
      {trickplay === null ? (
        <Text style={[styles.hint, ink]}>{t('media.player.holdHint')}</Text>
      ) : (
        <PlayerScrubPreview positionMs={hold.targetMs} chapter={null} trickplay={trickplay} />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  side: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: '46%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.md,
  },
  left: { left: 0 },
  right: { right: 0 },
  amount: { fontSize: TYPOGRAPHY.size.xl, fontWeight: TYPOGRAPHY.weight.bold },
  hint: { fontSize: TYPOGRAPHY.size.xs, textAlign: 'center', opacity: 0.9 },
})
