/** Cursor — where the answer is being written, inside a `Text`. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'

export function Cursor(): React.JSX.Element {
  const { colors } = useKitTheme()
  return <View testID="chat-cursor" style={[styles.cursor, { backgroundColor: colors.primary }]} />
}

const styles = StyleSheet.create({
  cursor: {
    width: SPACING.md,
    height: TYPOGRAPHY.size.lg,
    marginLeft: SPACING.sm,
    borderRadius: RADIUS.sm / 2,
  },
})
