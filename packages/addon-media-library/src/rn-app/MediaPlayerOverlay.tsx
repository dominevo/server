/**
 * MediaPlayerOverlay — the controls drawn over the picture: the top bar, the seek bar and the
 * buttons. On a touch screen the picture is dimmed and the play trio sits in its middle; under the
 * bar the buttons say their name and what is chosen. An upright window keeps the names under the
 * picture, so its top bar has none; a wide one has them beside Back. On a computer the picture
 * stays clear, fading to black only under the top bar and the one bottom row, where the trio and
 * the volume sit at the left.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import { useKitTheme } from '@dominevo/viewer-kit'
import { PlayerSeekBar, PlayerTopBar, type PlayerSeekBarProps } from './MediaPlayerBars.js'
import { PlayerActions, type PlayerAction } from './MediaPlayerControls.js'
import { MediaPlayerDock } from './MediaPlayerDock.js'
import type { SurfaceBand } from './media-player-gestures.js'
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
  /** Where the picture is in an upright window; `null` where it covers the window. */
  readonly band: SurfaceBand | null
  /** What plays, drawn beside Back; `null` in an upright window, which says it under the picture. */
  readonly title: React.ReactNode
  readonly onClose: () => void
  readonly topActions: readonly PlayerAction[]
  readonly bottomActions: readonly PlayerAction[]
  /** Back 10 s, play / pause, forward 10 s: the middle of the picture, the left of a computer's row. */
  readonly transport: React.ReactNode
  /** What follows the trio at the left of a computer's row (the next episode, the volume). */
  readonly leading?: React.ReactNode
  readonly seek: PlayerSeekBarProps
  /** The picture has a swipe under the top bar: only the bar's buttons take the finger. */
  readonly topPassTouches: boolean
  /** A finger is held on the picture: only the bar is drawn, at the place the hold has reached. */
  readonly holdMs: number | null
}

export function MediaPlayerOverlay({
  computer,
  insets,
  band,
  title,
  onClose,
  topActions,
  bottomActions,
  transport,
  leading,
  seek,
  topPassTouches,
  holdMs,
}: MediaPlayerOverlayProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const clear = withAlpha(colors.mediaBlack, 0)
  const dark = withAlpha(colors.mediaBlack, FADE_STRENGTH)
  const side = Math.max(insets.left, SPACING.xl)
  const holding = holdMs !== null
  const upright = band !== null
  const picture =
    band === null
      ? StyleSheet.absoluteFill
      : [styles.band, { top: band.top, height: band.bottom - band.top }]
  const foot = { paddingBottom: insets.bottom + SPACING.md, paddingHorizontal: side }
  if (holding) {
    return (
      <View style={styles.page} pointerEvents="none" testID="media-player-hold-bar">
        <View style={foot}>
          <PlayerSeekBar {...seek} positionMs={holdMs} thumbAtRest />
          {computer ? null : (
            <View style={styles.unseen}>
              <MediaPlayerDock actions={bottomActions} upright={upright} />
            </View>
          )}
        </View>
      </View>
    )
  }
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
          style={[picture, { backgroundColor: withAlpha(colors.mediaBlack, PHONE_DIM) }]}
        />
      )}
      <PlayerTopBar
        paddingTop={insets.top + SPACING.md}
        paddingHorizontal={side}
        title={title}
        onClose={onClose}
        actions={topActions}
        passTouches={topPassTouches}
      />

      {computer ? (
        <View style={styles.fill} pointerEvents="none" />
      ) : upright ? (
        <>
          <View style={picture} pointerEvents="box-none">
            {transport}
          </View>
          <View style={styles.fill} pointerEvents="none" />
        </>
      ) : (
        transport
      )}

      <View style={foot}>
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
          <MediaPlayerDock actions={bottomActions} upright={upright} />
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, justifyContent: 'flex-end' },
  fill: { flex: 1 },
  band: { position: 'absolute', left: 0, right: 0 },
  unseen: { opacity: 0 },
  topFade: { position: 'absolute', top: 0, left: 0, right: 0, height: TOP_FADE },
  bottomFade: { position: 'absolute', bottom: 0, left: 0, right: 0, height: BOTTOM_FADE },
})
