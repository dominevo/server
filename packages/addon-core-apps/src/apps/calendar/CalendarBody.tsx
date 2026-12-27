/**
 * CalendarBody — what sits under the nav row: the failure, the wait, the empty hub, or the view. What the hub has not
 * answered is never drawn as an empty calendar: a failed read is an error with Retry, a pending one a skeleton.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { EmptyState, SkeletonBox } from '@dominevo/viewer-kit'
import { ErrorState } from './kit-parts.js'
import { SCREEN_GUTTER } from './tokens.js'
import { AgendaView } from './AgendaView.js'
import { MonthExpanded } from './MonthExpanded.js'
import { MonthGridWide } from './MonthGridWide.js'
import { MonthView } from './MonthView.js'
import { TimeGridView } from './TimeGridView.js'
import { startOfDay, weekDays } from './calendar-dates.js'
import type { DayRange } from './calendar-nav.js'
import type { MonthMode } from './calendar-prefs.js'
import type { CalendarEntry, CalendarEvent, CalendarView } from './calendar-types.js'
import type { AgendaMore } from './use-agenda-more.js'
import type { HubRead } from './use-calendar-data.js'
import { useCalendarText } from './use-calendar-text.js'
import type { CalendarWeather } from './use-weather-forecast.js'

/** What the body draws: one of the Calendar section's views, or the Agenda section's list. */
export type CalendarBodyView = CalendarView | 'agenda'

export interface CalendarBodyProps {
  readonly wide: boolean
  readonly view: CalendarBodyView
  readonly monthMode: MonthMode
  readonly range: DayRange
  readonly anchorMs: number
  readonly selectedMs: number
  readonly todayMs: number
  readonly nowMs: number
  readonly locale: string
  readonly calendarsRead: HubRead<readonly CalendarEntry[]>
  readonly eventsRead: HubRead<readonly CalendarEvent[]>
  /** The events of the calendars the person has not hidden. */
  readonly events: readonly CalendarEvent[]
  /** A calendar that is shown cannot be read: the views say "could be read", never "nothing". */
  readonly blocked: boolean
  /** The Agenda's reading past its first window; only the Agenda section passes it. */
  readonly agendaMore?: AgendaMore
  readonly colorOf: (calendarId: string) => string
  readonly onSelectDay: (dayMs: number) => void
  readonly onOpenDay: (dayMs: number) => void
  readonly onOpenEvent: (event: CalendarEvent) => void
  /** What the month and the Agenda draw beside their days. */
  readonly weather: CalendarWeather
  readonly onOpenWeather: (date: string) => void
}

export function CalendarBody(props: CalendarBodyProps): React.JSX.Element {
  const t = useCalendarText()
  const {
    wide,
    view,
    monthMode,
    range,
    anchorMs,
    selectedMs,
    todayMs,
    nowMs,
    locale,
    calendarsRead,
    eventsRead,
    events,
    blocked,
    agendaMore,
    colorOf,
    onSelectDay,
    onOpenDay,
    onOpenEvent,
    weather,
    onOpenWeather,
  } = props
  if (calendarsRead.isError || (eventsRead.isError && eventsRead.data === undefined)) {
    return (
      <ErrorState
        title={t('v2.calendarApp.error.title')}
        body={t('v2.calendarApp.error.body')}
        onRetry={() => {
          calendarsRead.refetch()
          eventsRead.refetch()
        }}
      />
    )
  }
  if (calendarsRead.data === undefined || eventsRead.data === undefined) {
    return (
      <View style={styles.skeleton} testID="calendar-loading">
        <SkeletonBox style={styles.skeletonBlock} />
      </View>
    )
  }
  if (calendarsRead.data.length === 0) {
    return (
      <EmptyState
        icon="calendar"
        title={t('v2.calendarApp.noCalendars.title')}
        body={t('v2.calendarApp.noCalendars.body')}
      />
    )
  }
  if (view === 'agenda') {
    return (
      <AgendaView
        fromDayMs={range.firstDayMs}
        toDayMs={range.endDayMs}
        todayMs={todayMs}
        events={events}
        blocked={blocked}
        more={agendaMore}
        locale={locale}
        colorOf={colorOf}
        onOpenEvent={onOpenEvent}
        weather={weather}
        onOpenWeather={onOpenWeather}
      />
    )
  }
  if (view === 'month' && wide) {
    return (
      <View style={styles.gridWide}>
        <MonthGridWide
          anchorMs={anchorMs}
          selectedMs={selectedMs}
          todayMs={todayMs}
          events={events}
          locale={locale}
          colorOf={colorOf}
          onSelectDay={onSelectDay}
          onOpenEvent={onOpenEvent}
          weather={weather}
          onOpenWeather={onOpenWeather}
        />
      </View>
    )
  }
  if (view === 'month' && monthMode === 'expanded') {
    return (
      <MonthExpanded
        anchorMs={anchorMs}
        selectedMs={selectedMs}
        todayMs={todayMs}
        events={events}
        locale={locale}
        colorOf={colorOf}
        onOpenDay={onOpenDay}
        weather={weather}
      />
    )
  }
  if (view === 'month') {
    return (
      <MonthView
        anchorMs={anchorMs}
        selectedMs={selectedMs}
        todayMs={todayMs}
        events={events}
        blocked={blocked}
        locale={locale}
        colorOf={colorOf}
        onSelectDay={onSelectDay}
        onOpenEvent={onOpenEvent}
        weather={weather}
        onOpenWeather={onOpenWeather}
      />
    )
  }
  return (
    <TimeGridView
      days={view === 'week' ? weekDays(anchorMs) : [startOfDay(anchorMs)]}
      todayMs={todayMs}
      nowMs={nowMs}
      events={events}
      blocked={blocked}
      locale={locale}
      colorOf={colorOf}
      onOpenEvent={onOpenEvent}
    />
  )
}

const styles = StyleSheet.create({
  gridWide: { flex: 1, paddingHorizontal: SCREEN_GUTTER, paddingBottom: SCREEN_GUTTER },
  skeleton: { paddingHorizontal: SCREEN_GUTTER },
  skeletonBlock: { height: 240 },
})
