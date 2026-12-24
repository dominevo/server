/**
 * CalendarBlockedLine — the one line between the nav row and the body that says some shown calendars cannot be read, so
 * their events are missing and an empty view is not "nothing planned" (planning#1474). It is a button to where the list of
 * calendars is: the Calendars section on the phone, the Calendar section from the wide Agenda. On the wide Calendar the
 * list is already beside it and the line is plain text. It cannot be dismissed.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { CONTROL, ICON, SCREEN_GUTTER, SPACING, TYPOGRAPHY, withAlpha } from './tokens.js'
import { blockedToneKey, type BlockedNotice } from './calendar-blocked.js'
import { useCalendarText } from './use-calendar-text.js'

const LINE_KEYS = {
  'sign-in-required': 'v2.calendarApp.blocked.lineSignIn',
  unreachable: 'v2.calendarApp.blocked.lineUnreachable',
} as const

export interface CalendarBlockedLineProps {
  readonly notice: BlockedNotice
  /** Shows the section that lists the calendars; absent when the list is already on screen. */
  readonly onPress?: (() => void) | undefined
}

export function CalendarBlockedLine({
  notice,
  onPress,
}: CalendarBlockedLineProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const tone = colors[blockedToneKey(notice.reason)]
  const text = t(LINE_KEYS[notice.reason], {
    count: notice.names.length,
    name: notice.names[0] ?? '',
  })
  const content = (
    <>
      <Icon name="triangle-alert" size={ICON.md} color={tone} />
      <Text style={[styles.text, { color: tone }]}>{text}</Text>
      {onPress === undefined ? null : <Icon name="chevron-right" size={ICON.md} color={tone} />}
    </>
  )
  const style = [styles.line, { backgroundColor: withAlpha(tone, 0.12) }]
  if (onPress === undefined) {
    return (
      <View style={style} testID="calendar-blocked-line">
        {content}
      </View>
    )
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text}
      onPress={onPress}
      testID="calendar-blocked-line"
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
    marginBottom: SPACING.md,
  },
  // A touch target: at least 44 pt (the control scale has 48 as its large step), however short the text.
  pressable: { minHeight: CONTROL.lg },
  text: { flex: 1, fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
})
