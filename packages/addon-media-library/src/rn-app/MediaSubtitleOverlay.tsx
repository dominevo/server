/** MediaSubtitleOverlay — the subtitles the app draws over the picture. It takes no touch. */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { MediaSubtitleText } from './MediaSubtitleText.js'
import { pictureRect, subtitleBottom, subtitleFontSize, type Size } from './media-subtitle-box.js'
import type { SubtitleLook } from './media-subtitle-look.js'
import { activeCues, type VttCue } from './media-vtt.js'
import { SPACING } from './media-tokens.js'
import { useCueClock } from './use-cue-clock.js'

export interface MediaSubtitleOverlayProps {
  readonly cues: readonly VttCue[]
  readonly positionMs: number
  /** The picture moves now. */
  readonly running: boolean
  readonly speed: number
  readonly look: SubtitleLook
  readonly window: Size
  /** The picture's own size, `null` while not known. */
  readonly video: Size | null
  readonly insets: { readonly left: number; readonly right: number; readonly bottom: number }
  /** What a panel covers at the right, and a sheet at the foot. */
  readonly panelWidth: number
  readonly reserved: number
}

export function MediaSubtitleOverlay({
  cues,
  positionMs,
  running,
  speed,
  look,
  window,
  video,
  insets,
  panelWidth,
  reserved,
}: MediaSubtitleOverlayProps): React.JSX.Element | null {
  const ms = useCueClock(positionMs, running, speed)
  const shown = activeCues(cues, ms)
  if (shown.length === 0) return null
  const rect = pictureRect(window, video, panelWidth)
  const fontSize = subtitleFontSize(pictureRect(window, video, 0).height, look.size)
  const left = Math.max(rect.left, insets.left) + SPACING.md
  const right =
    Math.max(window.width - rect.left - rect.width, panelWidth, insets.right) + SPACING.md
  return (
    <View
      testID="media-subtitle-overlay"
      pointerEvents="none"
      style={[
        styles.box,
        {
          left,
          right,
          bottom: subtitleBottom({
            window,
            rect,
            height: look.height,
            safeBottom: insets.bottom,
            reserved,
          }),
        },
      ]}
    >
      {shown.map((cue, index) => (
        <MediaSubtitleText key={index} lines={cue.lines} look={look} fontSize={fontSize} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  box: { position: 'absolute', gap: SPACING.xs },
})
