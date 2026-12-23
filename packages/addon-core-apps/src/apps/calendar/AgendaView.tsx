/**
 * AgendaView — the next days that have something, as a list: a day heading ("Today" highlighted) and its events.
 */
import React, { useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { EmptyState, KitScreenScroll, useKitTheme } from '@dominevo/viewer-kit'
import { useCalendarText } from './use-calendar-text.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './tokens.js'
import { CalendarEventRow } from './CalendarEventRow.js'
import { isSameDay } from './calendar-dates.js'
import { longDayTitle } from './calendar-format.js'
import { agendaGroups } from './calendar-layout.js'
import type { CalendarEvent } from './calendar-types.js'

export interface AgendaViewProps {
  readonly fromDayMs: number
  readonly toDayMs: number
  readonly todayMs: number
  readonly events: readonly CalendarEvent[]
  /** A calendar that is shown cannot be read: an empty list is then not "nothing coming up". */
  readonly blocked: boolean
  readonly locale: string
  readonly colorOf: (calendarId: string) => string
  readonly onOpenEvent: (event: CalendarEvent) => void
}

export function AgendaView({ fromDayMs, toDayMs, todayMs, events, blocked, locale, colorOf, onOpenEvent }: AgendaViewProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const groups = useMemo(() => agendaGroups(events, fromDayMs, toDayMs), [events, fromDayMs, toDayMs])
  if (groups.length === 0) {
    return <EmptyState icon="calendar" title={t(blocked ? 'v2.calendarApp.emptyBlocked.title' : 'v2.calendarApp.emptyAgenda.title')} body={t(blocked ? 'v2.calendarApp.emptyBlocked.body' : 'v2.calendarApp.emptyAgenda.body')} testID="calendar-empty-agenda" />
  }
  return (
    <KitScreenScroll contentContainerStyle={styles.content}>
      {groups.map((group) => {
        const today = isSameDay(group.dayMs, todayMs)
        return (
          <View key={group.dayMs} style={styles.group}>
            <Text style={[styles.heading, { color: today ? colors.primary : colors.foregroundMuted }]}>
              {today ? `${t('v2.calendarApp.today')} · ${longDayTitle(group.dayMs, locale)}` : longDayTitle(group.dayMs, locale)}
            </Text>
            {group.events.map((event) => (
              <CalendarEventRow key={`${event.calendarId}:${event.id}`} event={event} color={colorOf(event.calendarId)} locale={locale} onPress={onOpenEvent} />
            ))}
          </View>
        )
      })}
    </KitScreenScroll>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SCREEN_GUTTER, paddingBottom: SPACING['3xl'], gap: SPACING.xl },
  group: { gap: SPACING.md },
  heading: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold, textTransform: 'uppercase' },
})
