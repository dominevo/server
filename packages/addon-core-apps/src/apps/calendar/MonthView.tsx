/**
 * MonthView — the month as a grid of days (Monday first, the ISO week of each row in the margin), a dot per calendar
 * with something on that day, the sky of the days that have a forecast, and the events of the chosen day under it. A tap on a day chooses it; the title row of the
 * screen steps the month.
 */
import React, { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { EmptyState, KitScreenScroll, useKitTheme } from '@dominevo/viewer-kit'
import { weekdayInitials } from './kit-parts.js'
import { useCalendarText } from './use-calendar-text.js'
import { ICON, RADIUS, SCREEN_GUTTER, SPACING, TABULAR, TYPOGRAPHY, withAlpha } from './tokens.js'
import { CalendarEventRow } from './CalendarEventRow.js'
import { isSameDay, monthGrid } from './calendar-dates.js'
import { dayTitle } from './calendar-format.js'
import { daySummary, eventsOnDay } from './calendar-layout.js'
import type { CalendarEvent } from './calendar-types.js'
import { DayWeather } from './DayWeather.js'
import type { CalendarWeather } from './use-weather-forecast.js'
import { WeatherCreditLine } from './WeatherCreditLine.js'
import { WeatherIcon } from './WeatherIcon.js'
import { CONDITION_KEYS } from './weather-look.js'
import { dateOfDay } from './weather-model.js'

export interface MonthViewProps {
  /** Any day of the month shown. */
  readonly anchorMs: number
  readonly selectedMs: number
  readonly todayMs: number
  readonly events: readonly CalendarEvent[]
  /** A calendar that is shown cannot be read: an empty day is then not "nothing planned". */
  readonly blocked: boolean
  readonly locale: string
  readonly colorOf: (calendarId: string) => string
  readonly onSelectDay: (dayMs: number) => void
  readonly onOpenEvent: (event: CalendarEvent) => void
  readonly weather: CalendarWeather
  readonly onOpenWeather: (date: string) => void
}

const CELL_HEIGHT = 48
const CELL_WITH_WEATHER = 58
const DOT = 6
const WEEK_COLUMN = 28

export function MonthView({
  anchorMs,
  selectedMs,
  todayMs,
  events,
  blocked,
  locale,
  colorOf,
  onSelectDay,
  onOpenEvent,
  weather,
  onOpenWeather,
}: MonthViewProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const weeks = useMemo(() => monthGrid(anchorMs), [anchorMs])
  const initials = useMemo(() => weekdayInitials(locale), [locale])
  const dayEvents = useMemo(() => eventsOnDay(events, selectedMs), [events, selectedMs])
  return (
    <KitScreenScroll contentContainerStyle={styles.content}>
      <View style={styles.weekdays}>
        <View style={styles.weekColumn} />
        {initials.map((letter, index) => (
          <Text key={index} style={[styles.weekday, { color: colors.foregroundMuted }]}>
            {letter}
          </Text>
        ))}
      </View>
      {weeks.map((week) => {
        // Only the weeks that have weather grow, all their days together.
        const withWeather = week.days.some((cell) => weather.days.has(dateOfDay(cell.dayMs)))
        return (
          <View key={week.days[0]?.dayMs} style={styles.week}>
            <Text style={[styles.weekNumber, TABULAR, { color: colors.foregroundSubtle }]}>
              {week.isoWeek.week}
            </Text>
            {week.days.map((cell) => {
              const selected = isSameDay(cell.dayMs, selectedMs)
              const today = isSameDay(cell.dayMs, todayMs)
              const summary = daySummary(events, cell.dayMs)
              const sky = weather.days.get(dateOfDay(cell.dayMs))
              const title = dayTitle(cell.dayMs, locale)
              return (
                <Pressable
                  key={cell.dayMs}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={
                    sky === undefined
                      ? title
                      : t('v2.calendarApp.weather.dayLabel', {
                          day: title,
                          condition: t(CONDITION_KEYS[sky.condition]),
                        })
                  }
                  onPress={() => onSelectDay(cell.dayMs)}
                  testID={`calendar-day-${cell.dayMs}`}
                  style={[styles.cell, withWeather ? styles.cellWithWeather : null]}
                >
                  <View
                    style={[
                      styles.number,
                      selected
                        ? { backgroundColor: colors.primary }
                        : today
                          ? { backgroundColor: withAlpha(colors.primary, 0.16) }
                          : null,
                    ]}
                  >
                    <Text
                      style={[
                        styles.numberText,
                        TABULAR,
                        {
                          color: selected
                            ? colors.primaryForeground
                            : today
                              ? colors.primary
                              : cell.inMonth
                                ? colors.foreground
                                : colors.foregroundDisabled,
                        },
                      ]}
                    >
                      {new Date(cell.dayMs).getDate()}
                    </Text>
                  </View>
                  {withWeather ? (
                    <View style={styles.sky}>
                      {sky === undefined ? null : (
                        <WeatherIcon condition={sky.condition} size={ICON.sm} />
                      )}
                    </View>
                  ) : null}
                  <View style={styles.dots}>
                    {summary.calendarIds.map((id) => (
                      <View key={id} style={[styles.dot, { backgroundColor: colorOf(id) }]} />
                    ))}
                  </View>
                </Pressable>
              )
            })}
          </View>
        )
      })}
      {weather.credit === null ? null : <WeatherCreditLine credit={weather.credit} />}
      <View style={styles.dayHeading}>
        <Text style={[styles.dayTitle, { color: colors.foregroundMuted }]}>
          {dayTitle(selectedMs, locale)}
        </Text>
        <DayWeather
          day={weather.days.get(dateOfDay(selectedMs))}
          locale={locale}
          onOpen={onOpenWeather}
        />
      </View>
      {dayEvents.length === 0 ? (
        <EmptyState
          fill={false}
          icon="calendar"
          title={t(blocked ? 'v2.calendarApp.emptyBlocked.title' : 'v2.calendarApp.emptyDay.title')}
          body={t(blocked ? 'v2.calendarApp.emptyBlocked.body' : 'v2.calendarApp.emptyDay.body')}
          testID="calendar-empty-day"
        />
      ) : (
        <View style={styles.list}>
          {dayEvents.map((event) => (
            <CalendarEventRow
              key={`${event.calendarId}:${event.id}`}
              event={event}
              color={colorOf(event.calendarId)}
              locale={locale}
              onPress={onOpenEvent}
            />
          ))}
        </View>
      )}
    </KitScreenScroll>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SCREEN_GUTTER, paddingBottom: SPACING['3xl'], gap: SPACING.md },
  weekdays: { flexDirection: 'row', alignItems: 'center' },
  weekColumn: { width: WEEK_COLUMN },
  weekday: {
    flex: 1,
    textAlign: 'center',
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  week: { flexDirection: 'row', alignItems: 'center' },
  weekNumber: {
    width: WEEK_COLUMN,
    fontSize: TYPOGRAPHY.size.xs,
    fontWeight: TYPOGRAPHY.weight.regular,
  },
  cell: {
    flex: 1,
    height: CELL_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
  },
  cellWithWeather: { height: CELL_WITH_WEATHER, justifyContent: 'flex-start' },
  sky: { height: ICON.sm, justifyContent: 'center' },
  number: {
    width: 30,
    height: 30,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  dots: { flexDirection: 'row', gap: SPACING.xs, height: DOT },
  dot: { width: DOT, height: DOT, borderRadius: RADIUS.pill },
  dayHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    marginTop: SPACING.lg,
  },
  dayTitle: {
    flexShrink: 1,
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.bold,
    textTransform: 'uppercase',
  },
  list: { gap: SPACING.md },
})
