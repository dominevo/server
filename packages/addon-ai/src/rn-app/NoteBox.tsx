/** NoteBox — a card that says something in one or two lines, and what can be done about it, side by side under them. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'

export interface BoxAction {
  /** Ends the testID of its button. */
  readonly id: string
  readonly label: string
  readonly onPress: () => void
}

export interface NoteBoxProps {
  readonly testID: string
  readonly lines: readonly string[]
  readonly actions: readonly BoxAction[]
}

export function NoteBox({ testID, lines, actions }: NoteBoxProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View testID={testID} style={[styles.card, { backgroundColor: colors.backgroundElevated }]}>
      {lines.map((line) => (
        <Text key={line} style={[styles.text, { color: colors.foreground }]}>
          {line}
        </Text>
      ))}
      {actions.length === 0 ? null : (
        <View style={styles.actions}>
          {actions.map(({ id, label, onPress }) => (
            <Pressable
              key={id}
              testID={`${testID}-${id}`}
              accessibilityRole="button"
              hitSlop={SPACING.lg}
              onPress={onPress}
            >
              <Text style={[styles.text, styles.actionText, { color: colors.primary }]}>
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.xl,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
    gap: SPACING.md,
  },
  text: { fontSize: TYPOGRAPHY.size.md, lineHeight: TYPOGRAPHY.size.xl },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING['2xl'] },
  actionText: { fontWeight: TYPOGRAPHY.weight.medium },
})
