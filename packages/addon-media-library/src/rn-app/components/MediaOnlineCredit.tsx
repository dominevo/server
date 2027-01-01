/**
 * MediaOnlineCredit — the provider's credit, with its link: its terms ask for it wherever subtitles
 * are searched or picked.
 */
import React from 'react'
import { Linking, Pressable, StyleSheet, Text } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'

export const SUBTITLE_PROVIDER_URL = 'https://opensubtitles.com'

export function MediaOnlineCredit(): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <Pressable
      accessibilityRole="link"
      style={styles.press}
      onPress={() => {
        void Linking.openURL(SUBTITLE_PROVIDER_URL)
      }}
    >
      <Text style={[styles.text, { color: colors.primary }]}>{t('media.player.onlineCredit')}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  press: { paddingHorizontal: SPACING.xl, paddingVertical: SPACING.md },
  text: { fontSize: TYPOGRAPHY.size.sm, textAlign: 'center' },
})
