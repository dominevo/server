/** SettingsText — the small words around a card of the settings: what it is, above it, and what holds for it, under it. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { SPACING, TYPOGRAPHY } from './tokens.js'

interface WordsProps {
  readonly children: string
}

export function CardLabel({ children }: WordsProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Text
      accessibilityRole="header"
      style={[styles.small, styles.label, { color: colors.foregroundMuted }]}
    >
      {children}
    </Text>
  )
}

export function CardNote({ children }: WordsProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Text style={[styles.small, styles.note, { color: colors.foregroundMuted }]}>{children}</Text>
  )
}

const styles = StyleSheet.create({
  small: {
    fontSize: TYPOGRAPHY.size.sm,
    lineHeight: SPACING.xl,
    paddingHorizontal: SPACING.xs,
  },
  // Close to the card each is about.
  label: { fontWeight: TYPOGRAPHY.weight.medium, marginBottom: -SPACING.md },
  note: { marginTop: -SPACING.md },
})
