/**
 * CalendarEventRow — one event in a list (a day of the month view, the agenda): a bar in its calendar's colour, the title,
 * the hours (or "All day") and the place. Pressing it opens the event.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { useCalendarText } from './use-calendar-text.js'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY } from './tokens.js'
import { timeRange } from './calendar-format.js'
import type { CalendarEvent } from './calendar-types.js'

export interface CalendarEventRowProps {
  readonly event: CalendarEvent
  readonly color: string
  readonly locale: string
  readonly onPress: (event: CalendarEvent) => void
  readonly testID?: string
}

const BAR_WIDTH = 4

export function CalendarEventRow({ event, color, locale, onPress, testID }: CalendarEventRowProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const hours = timeRange(event, locale) ?? t('v2.calendarApp.allDay')
  const place = event.location !== undefined && event.location !== '' ? ` · ${event.location}` : ''
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${event.title}, ${hours}`}
      onPress={() => onPress(event)}
      testID={testID}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? colors.surfaceHover : colors.surface, borderColor: colors.borderSubtle }]}
    >
      <View style={[styles.bar, { backgroundColor: color }]} />
      <View style={styles.text}>
        <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={1}>
          {event.title}
        </Text>
        <Text style={[styles.meta, TABULAR, { color: colors.foregroundMuted }]} numberOfLines={1}>
          {`${hours}${place}`}
        </Text>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'stretch', borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.lg, overflow: 'hidden' },
  bar: { width: BAR_WIDTH },
  text: { flex: 1, paddingVertical: SPACING.lg, paddingHorizontal: SPACING.lg, gap: SPACING.xs },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.medium },
  meta: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.regular },
})
