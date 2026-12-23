/**
 * MediaSkipIntro — the "Skip intro" pill, bottom-right like the next card,
 * shown while the position is inside the intro marker, controls or not.
 */
import React from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'

const HIT = 44

export interface MediaSkipIntroProps {
  readonly bottom: number
  readonly right: number
  readonly onSkip: () => void
  /** The pill's word; "Skip intro" unless given ("Skip credits"). */
  readonly label?: string
  readonly testID?: string
}

export function MediaSkipIntro({
  bottom,
  right,
  onSkip,
  label,
  testID = 'media-skip-intro',
}: MediaSkipIntroProps): React.JSX.Element {
  const t = useMediaT()
  const text = label ?? t('media.player.skipIntro')
  const { colors } = useKitTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text}
      onPress={onSkip}
      // ui-check-ok: React Native style array, theme colours at render like MediaNextCard
      style={[
        styles.pill,
        {
          bottom,
          right,
          backgroundColor: withAlpha(colors.mediaBlack, 0.8),
          borderColor: withAlpha(colors.onPicture, 0.2),
        },
      ]}
      testID={testID}
    >
      {/* ui-check-ok: React Native style, theme colour at render */}
      <Text style={[styles.label, { color: colors.onPicture }]}>{text}</Text>
    </Pressable>
  )
}

// ui-check-ok: React Native StyleSheet, layout tokens only
const styles = StyleSheet.create({
  pill: {
    position: 'absolute',
    minHeight: HIT,
    minWidth: HIT,
    justifyContent: 'center',
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: SPACING.xl,
  },
  label: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold },
})
