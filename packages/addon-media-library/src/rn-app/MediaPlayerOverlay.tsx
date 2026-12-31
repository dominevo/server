/**
 * MediaPlayerOverlay — the controls drawn over the picture: the top bar, the seek bar and the
 * rows of buttons. On a phone the picture is dimmed whole and the play trio sits in its middle;
 * on a computer the picture stays clear, fading to black only under the top bar and the one
 * bottom row, where the trio and the volume sit at the left.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import { useKitTheme } from '@dominevo/viewer-kit'
import { PlayerSeekBar, PlayerTopBar, type PlayerSeekBarProps } from './MediaPlayerBars.js'
import { PlayerActions, type PlayerAction } from './MediaPlayerControls.js'
import { SPACING, withAlpha } from './media-tokens.js'

/** How far the fades of a computer's player reach into the picture. */
const TOP_FADE = 140
const BOTTOM_FADE = 200
const FADE_STRENGTH = 0.8
const PHONE_DIM = 0.45

export interface PlayerOverlayInsets {
  readonly top: number
  readonly bottom: number
  readonly left: number
}

export interface MediaPlayerOverlayProps {
  readonly computer: boolean
  readonly insets: PlayerOverlayInsets
  readonly title: string
  readonly subtitle: string
  readonly resolution: string | null
  readonly onClose: () => void
  readonly topActions: readonly PlayerAction[]
  readonly bottomActions: readonly PlayerAction[]
  /** Back 10 s, play / pause, forward 10 s: the middle of a phone, the left of a computer's row. */
  readonly transport: React.ReactNode
  /** What follows the trio at the left of a computer's row (the next episode, the volume). */
  readonly leading?: React.ReactNode
  readonly seek: PlayerSeekBarProps
  /** The picture has a swipe under the top bar: only the bar's buttons take the finger. */
  readonly topPassTouches: boolean
}

export function MediaPlayerOverlay({
  computer,
  insets,
  title,
  subtitle,
  resolution,
  onClose,
  topActions,
  bottomActions,
  transport,
  leading,
  seek,
  topPassTouches,
}: MediaPlayerOverlayProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const clear = withAlpha(colors.mediaBlack, 0)
  const dark = withAlpha(colors.mediaBlack, FADE_STRENGTH)
  const side = Math.max(insets.left, SPACING.xl)
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none" testID="media-player-overlay">
      {computer ? (
        <>
          <View style={styles.topFade} pointerEvents="none" testID="media-player-fade">
            <LinearGradient colors={[dark, clear]} style={StyleSheet.absoluteFill} />
          </View>
          <View style={styles.bottomFade} pointerEvents="none" testID="media-player-fade">
            <LinearGradient colors={[clear, dark]} style={StyleSheet.absoluteFill} />
          </View>
        </>
      ) : (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: withAlpha(colors.mediaBlack, PHONE_DIM) },
          ]}
        />
      )}
      <PlayerTopBar
        paddingTop={insets.top + SPACING.md}
        paddingHorizontal={side}
        title={title}
        subtitle={subtitle}
        resolution={resolution}
        onClose={onClose}
        actions={topActions}
        passTouches={topPassTouches}
      />

      {computer ? <View style={styles.fill} pointerEvents="none" /> : transport}

      <View style={{ paddingBottom: insets.bottom + SPACING.md, paddingHorizontal: side }}>
        <PlayerSeekBar {...seek} thumbAtRest={computer} />
        {computer ? (
          <PlayerActions
            actions={bottomActions}
            leading={
              <>
                {transport}
                {leading}
              </>
            }
          />
        ) : (
          <PlayerActions actions={bottomActions} />
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  topFade: { position: 'absolute', top: 0, left: 0, right: 0, height: TOP_FADE },
  bottomFade: { position: 'absolute', bottom: 0, left: 0, right: 0, height: BOTTOM_FADE },
})
