/**
 * MediaSubtitleShortStyle — the player's part of the subtitle look: the ready looks, the size, and
 * the way to the rest. Beside a track that is not drawn by the app, one line says so instead of
 * controls that would change nothing.
 */
import React from 'react'
import { Platform, StyleSheet, Text, View } from 'react-native'
import { MenuRow, Section, useKitTheme, Icon } from '@dominevo/viewer-kit'
import { MediaSlider } from './MediaSlider.js'
import { MediaSubtitlePresets } from './MediaSubtitlePresets.js'
import { SUBTITLE_SIZE_RANGE } from '../media-subtitle-look.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import type { SubtitleLookHandle } from '../use-subtitle-look.js'
import { useMediaT } from '../use-media-t.js'

/** Who draws the chosen track: the app, or the device with its own look (pictures cannot be restyled). */
export type SubtitleDrawing = 'app' | 'device' | 'pictures'

export interface MediaSubtitleShortStyleProps {
  readonly handle: SubtitleLookHandle
  readonly drawing: SubtitleDrawing
  readonly onMore: () => void
}

export function MediaSubtitleShortStyle({
  handle,
  drawing,
  onMore,
}: MediaSubtitleShortStyleProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const { look } = handle
  return (
    <View style={styles.box}>
      {drawing === 'app' ? null : (
        <Text
          testID={`media-subtitle-drawn-by-${drawing}`}
          style={[styles.note, { color: colors.foregroundMuted }]}
        >
          {t(
            drawing === 'pictures'
              ? 'media.subtitles.pictures'
              : // an Android phone takes the size for its own captions, and nothing else
                Platform.OS === 'android'
                ? 'media.subtitles.deviceDrawnSize'
                : 'media.subtitles.deviceDrawn',
          )}
        </Text>
      )}
      <Section title={t('media.subtitles.style')}>
        <MediaSubtitlePresets selected={look.preset} onPick={handle.pick} />
      </Section>
      <Section>
        <MediaSlider
          testID="media-subtitle-size"
          label={t('media.subtitles.size')}
          value={look.size}
          {...SUBTITLE_SIZE_RANGE}
          format={(value) => t('media.subtitles.percent', { value })}
          onPreview={(size) => handle.preview(size === null ? null : { size })}
          onCommit={(size) => handle.change({ size })}
        />
        <MenuRow
          testID="media-subtitle-more"
          label={t('media.subtitles.more')}
          trailing={<Icon name="chevron-right" size={18} color={colors.foregroundMuted} />}
          onPress={onMore}
        />
      </Section>
    </View>
  )
}

const styles = StyleSheet.create({
  box: { gap: SPACING.md, paddingHorizontal: SPACING.lg },
  note: { fontSize: TYPOGRAPHY.size.sm },
})
