/**
 * EventChip — an event as a one-line tinted chip with a left edge in its calendar's colour: the month cells' unit.
 * The wide month adds the hours and makes it a button; the phone's expanded month shows the title only and leaves the
 * tap to its day cell.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY, withAlpha } from './tokens.js'
import { clockLabel } from './calendar-format.js'
import type { CalendarEvent } from './calendar-types.js'

export interface EventChipProps {
  readonly event: CalendarEvent
  readonly color: string
  readonly locale: string
  /** Put the start time before the title (a timed event only). */
  readonly showTime?: boolean
  /** Makes the chip a button; without it the chip is plain content of its cell. */
  readonly onPress?: (event: CalendarEvent) => void
  /** A fixed line height, so a cell can count how many chips fit. */
  readonly lineHeight?: number
  readonly compact?: boolean
}

const BAR = 3
const BAR_COMPACT = 2

export function EventChip({ event, color, locale, showTime = false, onPress, lineHeight, compact = false }: EventChipProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const style = [
    compact ? styles.chipCompact : styles.chip,
    { backgroundColor: withAlpha(color, 0.18), borderLeftColor: color },
  ]
  const text = (
    <Text numberOfLines={1} style={[styles.chipText, lineHeight !== undefined ? { lineHeight } : null, { color: colors.foreground }]}>
      {showTime && event.allDay !== true ? <Text style={[TABULAR, { color: colors.foregroundMuted }]}>{`${clockLabel(event.startMs, locale)} `}</Text> : ''}
      {event.title}
    </Text>
  )
  if (onPress === undefined) return <View style={style}>{text}</View>
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={event.title} onPress={() => onPress(event)} style={style}>
      {text}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  chip: { borderLeftWidth: BAR, borderRadius: RADIUS.sm, paddingHorizontal: SPACING.md, paddingVertical: SPACING.xs },
  chipCompact: { borderLeftWidth: BAR_COMPACT, borderRadius: RADIUS.sm, paddingHorizontal: SPACING.xs },
  chipText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.medium },
})
