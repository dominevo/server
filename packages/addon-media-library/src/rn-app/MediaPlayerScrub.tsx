/**
 * MediaPlayerScrub — what floats above the seek bar's thumb while the bar is being scrubbed: the
 * trickplay tile when the hub has one, the time and the chapter name.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Image } from 'expo-image'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { formatClock } from './media-progress.js'
import { cueAt, tileRect } from './media-trickplay.js'
import type { TrickplayData } from './use-trickplay.js'
import { useKitTheme } from '@dominevo/viewer-kit'

/** The width of the preview; the tile is scaled to it. */
export const SCRUB_PREVIEW_WIDTH = 160

export interface PlayerScrubPreviewProps {
  readonly positionMs: number
  readonly chapter: string | null
  readonly trickplay: TrickplayData | null
}

export function PlayerScrubPreview({
  positionMs,
  chapter,
  trickplay,
}: PlayerScrubPreviewProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const cue = trickplay === null ? null : cueAt(trickplay.cues, positionMs)
  const source = trickplay === null || cue === null ? null : trickplay.sourceOf(cue)
  const rect =
    trickplay === null || cue === null ? null : tileRect(cue, trickplay.cues, SCRUB_PREVIEW_WIDTH)
  return (
    <View
      pointerEvents="none"
      testID="media-scrub-preview"
      style={[styles.box, { backgroundColor: withAlpha(colors.mediaBlack, 0.8) }]}
    >
      {rect !== null && source !== null ? (
        <View style={{ width: rect.width, height: rect.height, overflow: 'hidden' }}>
          <Image
            source={source}
            contentFit="cover"
            cachePolicy="memory-disk"
            style={{
              position: 'absolute',
              left: rect.left,
              top: rect.top,
              width: rect.sheetWidth,
              height: rect.sheetHeight,
            }}
          />
        </View>
      ) : null}
      <Text style={[styles.time, TABULAR, { color: colors.onPicture }]}>
        {formatClock(positionMs)}
      </Text>
      {chapter === null ? null : (
        <Text style={[styles.chapter, { color: colors.onPicture }]} numberOfLines={2}>
          {chapter}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  box: {
    width: SCRUB_PREVIEW_WIDTH,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
    alignItems: 'center',
    paddingBottom: SPACING.sm,
  },
  time: {
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.bold,
    paddingTop: SPACING.sm,
  },
  chapter: {
    fontSize: TYPOGRAPHY.size.sm,
    paddingHorizontal: SPACING.md,
    textAlign: 'center',
    opacity: 0.85,
  },
})
