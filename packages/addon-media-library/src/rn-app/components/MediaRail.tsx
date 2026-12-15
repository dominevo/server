/**
 * MediaRail — a titled horizontal shelf of the media home. The shelf scrolls
 * sideways inside the page gutter; its title is a header for assistive tech.
 */
import React from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useKitTheme } from '@dominevo/viewer-kit'

export interface MediaRailProps {
  readonly title: string
  readonly children: React.ReactNode
  readonly testID?: string
}

export function MediaRail({ title, children, testID }: MediaRailProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.rail} testID={testID}>
      <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
        {title}
      </Text>
      {/* scroll-inset-ok: a horizontal strip, not a screen scroller */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {children}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  rail: { gap: SPACING.lg },
  title: { paddingHorizontal: SCREEN_GUTTER, fontSize: 17, fontWeight: TYPOGRAPHY.weight.medium },
  row: { paddingHorizontal: SCREEN_GUTTER, gap: SPACING.lg },
})
