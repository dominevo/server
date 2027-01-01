/** A muted sentence under a section of a page; `tone` for what has to be noticed. */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'

export interface MediaPageNoteProps {
  readonly text: string
  /** `warning`: framed in the warning colour. `danger`: something was not done. */
  readonly tone?: 'muted' | 'warning' | 'danger'
  readonly testID?: string
}

export function MediaPageNote({
  text,
  tone = 'muted',
  testID,
}: MediaPageNoteProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const id = testID === undefined ? {} : { testID }
  if (tone === 'warning') {
    return (
      <View
        {...id}
        style={[styles.frame, { borderColor: colors.warning, backgroundColor: colors.surface }]}
      >
        <Text style={[styles.framed, { color: colors.foreground }]}>{text}</Text>
      </View>
    )
  }
  const color = tone === 'danger' ? colors.danger : colors.foregroundMuted
  return (
    <Text {...id} style={[styles.note, { color }]}>
      {text}
    </Text>
  )
}

const styles = StyleSheet.create({
  note: { fontSize: TYPOGRAPHY.size.sm, paddingHorizontal: SPACING.md },
  frame: {
    borderWidth: 1,
    borderRadius: RADIUS.xl,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
  },
  framed: { fontSize: TYPOGRAPHY.size.md },
})
