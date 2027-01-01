/** MediaSubtitlePresets — the five ready looks, each on a small picture; the one in use is ringed. */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { MediaSubtitleScene } from './MediaSubtitleScene.js'
import {
  SUBTITLE_PRESET_IDS,
  SUBTITLE_PRESETS,
  type SubtitlePreset,
} from '../media-subtitle-look.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'

const TILE_HEIGHT = 44
const TILE_FONT = 17
/** The text of a tile sits higher than on a film, which the tile is too low to show. */
const TILE_LIFT = 20
const RING = 3

export const PRESET_LABEL: Readonly<Record<SubtitlePreset, string>> = {
  classic: 'media.subtitles.preset.classic',
  box: 'media.subtitles.preset.box',
  yellow: 'media.subtitles.preset.yellow',
  contrast: 'media.subtitles.preset.contrast',
  soft: 'media.subtitles.preset.soft',
}

export interface MediaSubtitlePresetsProps {
  readonly selected: SubtitlePreset
  readonly onPick: (preset: SubtitlePreset) => void
}

export function MediaSubtitlePresets({
  selected,
  onPick,
}: MediaSubtitlePresetsProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <View style={styles.row}>
      {SUBTITLE_PRESET_IDS.map((id) => (
        <Pressable
          key={id}
          accessibilityRole="button"
          accessibilityLabel={t(PRESET_LABEL[id])}
          accessibilityState={{ selected: selected === id }}
          testID={`media-subtitle-preset-${id}`}
          onPress={() => onPick(id)}
          style={styles.tile}
        >
          <View
            style={[styles.ring, { borderColor: selected === id ? colors.primary : 'transparent' }]}
          >
            <MediaSubtitleScene
              look={{ ...SUBTITLE_PRESETS[id], height: TILE_LIFT }}
              lines={['Aa']}
              height={TILE_HEIGHT}
              fontSize={TILE_FONT}
            />
          </View>
          <Text style={[styles.name, { color: colors.foreground }]}>{t(PRESET_LABEL[id])}</Text>
        </Pressable>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: SPACING.sm, padding: SPACING.md },
  tile: { flex: 1, alignItems: 'center', gap: SPACING.xs },
  ring: {
    alignSelf: 'stretch',
    borderWidth: RING,
    borderRadius: RADIUS.xl + RING,
    padding: 0,
  },
  name: { fontSize: TYPOGRAPHY.size.xs, textAlign: 'center' },
})
