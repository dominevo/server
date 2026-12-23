/**
 * TimeGridView — the week (seven columns) and the day (one column) on the shared `TimeGrid`: the all-day strip, the
 * overlap lanes and a now line on today's column. Above the hours, the week shows its days' initials and numbers.
 */
import React, { useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme, type TimeGridColumn } from '@dominevo/viewer-kit'
import { TIME_GRID_GUTTER, TimeGrid } from './kit-parts.js'
import { useCalendarText } from './use-calendar-text.js'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY, withAlpha } from './tokens.js'
import { isSameDay, wallClockMinutes } from './calendar-dates.js'
import { clockLabel, hourLabel, timeRange, weekdayLetter } from './calendar-format.js'
import { layoutDay } from './calendar-layout.js'
import type { CalendarEvent } from './calendar-types.js'

export interface TimeGridViewProps {
  /** One local midnight per column. */
  readonly days: readonly number[]
  readonly todayMs: number
  readonly nowMs: number
  readonly events: readonly CalendarEvent[]
  /** A calendar that is shown cannot be read: an empty day is then not "nothing planned". */
  readonly blocked: boolean
  readonly locale: string
  readonly colorOf: (calendarId: string) => string
  readonly onOpenEvent: (event: CalendarEvent) => void
  /** Tapping a day's header picks it (the week view jumps to that day). */
  readonly onPickDay?: (dayMs: number) => void
}

export function TimeGridView({ days, todayMs, nowMs, events, blocked, locale, colorOf, onOpenEvent }: TimeGridViewProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const byKey = useMemo(() => new Map(events.map((event) => [`${event.calendarId}:${event.id}`, event])), [events])
  const columns = useMemo<readonly TimeGridColumn[]>(
    () =>
      days.map((dayMs) => {
        const layout = layoutDay(events, dayMs)
        return {
          key: String(dayMs),
          strip: layout.allDay.map((event) => ({ id: `${event.calendarId}:${event.id}`, title: event.title, color: colorOf(event.calendarId) })),
          blocks: layout.timed.map((placement) => ({
            id: `${placement.event.calendarId}:${placement.event.id}`,
            startMin: placement.startMin,
            endMin: placement.endMin,
            column: placement.column,
            columns: placement.columns,
            title: placement.event.title,
            detail: `${timeRange(placement.event, locale) ?? clockLabel(placement.event.startMs, locale)}${placement.event.location ? ` · ${placement.event.location}` : ''}`,
            color: colorOf(placement.event.calendarId),
          })),
        }
      }),
    [days, events, colorOf, locale],
  )
  const todayColumn = days.findIndex((day) => isSameDay(day, todayMs))
  const now = todayColumn >= 0 ? { column: todayColumn, minutes: wallClockMinutes(nowMs) } : undefined
  return (
    <View style={styles.root}>
      {days.length > 1 ? (
        <View style={styles.header}>
          <View style={styles.gutter} />
          {days.map((dayMs) => {
            const today = isSameDay(dayMs, todayMs)
            return (
              <View key={dayMs} style={styles.headerCell}>
                <Text style={[styles.letter, { color: colors.foregroundMuted }]}>{weekdayLetter(dayMs, locale)}</Text>
                <View style={[styles.number, today ? { backgroundColor: withAlpha(colors.primary, 0.16) } : null]}>
                  <Text style={[styles.numberText, TABULAR, { color: today ? colors.primary : colors.foreground }]}>{new Date(dayMs).getDate()}</Text>
                </View>
              </View>
            )
          })}
        </View>
      ) : null}
      <TimeGrid
        columns={columns}
        hourLabel={(hour) => hourLabel(hour, locale)}
        allDayLabel={t('v2.calendarApp.allDay')}
        now={now}
        onBlockPress={(id) => {
          const event = byKey.get(id)
          if (event !== undefined) onOpenEvent(event)
        }}
        empty={days.length === 1 ? <Text style={{ color: colors.foregroundMuted }}>{t(blocked ? 'v2.calendarApp.emptyBlocked.body' : 'v2.calendarApp.emptyDay.title')}</Text> : undefined}
        testID="calendar-time-grid"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', paddingBottom: SPACING.md },
  gutter: { width: TIME_GRID_GUTTER },
  headerCell: { flex: 1, alignItems: 'center', gap: SPACING.xs },
  letter: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.medium },
  number: { width: 26, height: 26, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  numberText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
