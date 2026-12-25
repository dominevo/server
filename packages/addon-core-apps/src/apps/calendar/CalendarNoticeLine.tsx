/**
 * CalendarNoticeLine — a tinted line with a warning mark that says something is not working as the page suggests. With
 * `onPress` it is a button to where the person can fix it; without, plain text. It cannot be dismissed.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon } from '@dominevo/viewer-kit'
import { CONTROL, ICON, RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY, withAlpha } from './tokens.js'

export interface CalendarNoticeLineProps {
  /** A theme colour. */
  readonly tone: string
  readonly text: string
  readonly onPress?: (() => void) | undefined
  /** Among cards in a column (rounded, no margin of its own) rather than across the page. */
  readonly card?: boolean
  readonly testID: string
}

export function CalendarNoticeLine({
  tone,
  text,
  onPress,
  card = false,
  testID,
}: CalendarNoticeLineProps): React.JSX.Element {
  const content = (
    <>
      <Icon name="triangle-alert" size={ICON.md} color={tone} />
      <Text style={[styles.text, { color: tone }]}>{text}</Text>
      {onPress === undefined ? null : <Icon name="chevron-right" size={ICON.md} color={tone} />}
    </>
  )
  const style = [
    styles.line,
    card ? styles.card : styles.across,
    { backgroundColor: withAlpha(tone, 0.12) },
  ]
  if (onPress === undefined) {
    return (
      <View style={style} testID={testID}>
        {content}
      </View>
    )
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text}
      onPress={onPress}
      testID={testID}
      style={[style, styles.pressable]}
    >
      {content}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SCREEN_GUTTER,
    paddingVertical: SPACING.md,
  },
  across: { marginBottom: SPACING.md },
  card: { borderRadius: RADIUS.xl },
  // A touch target: at least 44 pt (the control scale has 48 as its large step), however short the text.
  pressable: { minHeight: CONTROL.lg },
  text: { flex: 1, fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
})
