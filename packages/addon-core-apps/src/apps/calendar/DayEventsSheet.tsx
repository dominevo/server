/**
 * DayEventsSheet — one day's full list, opened from the expanded month: the day's title, its weather, its events as
 * rows (or the empty state), and who the weather comes from. A tap on an event hands over to the screen, which closes this sheet before the next one opens.
 */
import React from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { EmptyState, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { useCalendarText } from './use-calendar-text.js'
import { SPACING } from './tokens.js'
import { CalendarEventRow } from './CalendarEventRow.js'
import { longDayTitle } from './calendar-format.js'
import { eventsOnDay } from './calendar-layout.js'
import type { CalendarEvent } from './calendar-types.js'
import { CalendarWeatherCredit } from './CalendarWeatherCredit.js'
import { DayWeather } from './DayWeather.js'
import type { CalendarWeather } from './use-weather-forecast.js'
import { dateOfDay } from './weather-model.js'

export interface DayEventsSheetProps {
  /** The day shown (local midnight), or `null` when the sheet is closed. */
  readonly dayMs: number | null
  readonly events: readonly CalendarEvent[]
  /** A calendar that is shown cannot be read: an empty day is then not "nothing planned". */
  readonly blocked: boolean
  readonly locale: string
  readonly colorOf: (calendarId: string) => string
  readonly onOpenEvent: (event: CalendarEvent) => void
  readonly weather: CalendarWeather
  readonly onOpenWeather: (date: string) => void
  readonly onClose: () => void
}

export function DayEventsSheet({
  dayMs,
  events,
  blocked,
  locale,
  colorOf,
  onOpenEvent,
  weather,
  onOpenWeather,
  onClose,
}: DayEventsSheetProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const dayEvents = dayMs === null ? [] : eventsOnDay(events, dayMs)
  const sky = dayMs === null ? undefined : weather.days.get(dateOfDay(dayMs))
  const title = dayMs === null ? t('v2.calendarApp.title') : longDayTitle(dayMs, locale)
  return (
    <SheetModal
      visible={dayMs !== null}
      onClose={onClose}
      dialogLabel={title}
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.background, paddingBottom: insets.bottom + SPACING.xl },
      ]}
    >
      {dayMs === null ? null : (
        <>
          <SheetHeader title={title} onClose={onClose} testID="calendar-day-sheet-header" />
          <DayWeather day={sky} locale={locale} onOpen={onOpenWeather} />
          {dayEvents.length === 0 ? (
            <EmptyState
              fill={false}
              icon="calendar"
              title={t(
                blocked ? 'v2.calendarApp.emptyBlocked.title' : 'v2.calendarApp.emptyDay.title',
              )}
              body={t(
                blocked ? 'v2.calendarApp.emptyBlocked.body' : 'v2.calendarApp.emptyDay.body',
              )}
              testID="calendar-day-sheet-empty"
            />
          ) : (
            <ScrollView contentContainerStyle={styles.list}>
              {dayEvents.map((event) => (
                <CalendarEventRow
                  key={`${event.calendarId}:${event.id}`}
                  event={event}
                  color={colorOf(event.calendarId)}
                  locale={locale}
                  onPress={onOpenEvent}
                />
              ))}
            </ScrollView>
          )}
          {sky === undefined ? null : <CalendarWeatherCredit weather={weather} locale={locale} />}
        </>
      )}
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: SPACING.xl, paddingTop: SPACING.xl, gap: SPACING.lg },
  list: { gap: SPACING.md },
})
