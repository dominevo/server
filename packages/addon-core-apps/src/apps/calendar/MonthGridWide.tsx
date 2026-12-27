/**
 * MonthGridWide — the month on a wide screen: bordered day cells that fill the height, each listing its events as chips
 * (hours + title, tinted in the calendar's colour) with "+N more" past a few. A tap on a chip opens the event, a tap on
 * the cell's number chooses the day.
 */
import React, { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { weekdayInitials } from './kit-parts.js'
import { useCalendarText } from './use-calendar-text.js'
import { ICON, RADIUS, SPACING, TABULAR, TYPOGRAPHY } from './tokens.js'
import { isSameDay, monthGrid } from './calendar-dates.js'
import { EventChip } from './EventChip.js'
import { eventsOnDay } from './calendar-layout.js'
import type { CalendarEvent } from './calendar-types.js'
import type { CalendarWeather } from './use-weather-forecast.js'
import { WeatherCreditLine } from './WeatherCreditLine.js'
import { WeatherIcon } from './WeatherIcon.js'
import { dateTitle } from './weather-format.js'
import { CONDITION_KEYS } from './weather-look.js'
import { dateOfDay } from './weather-model.js'

export interface MonthGridWideProps {
  readonly anchorMs: number
  readonly selectedMs: number
  readonly todayMs: number
  readonly events: readonly CalendarEvent[]
  readonly locale: string
  readonly colorOf: (calendarId: string) => string
  readonly onSelectDay: (dayMs: number) => void
  readonly onOpenEvent: (event: CalendarEvent) => void
  readonly weather: CalendarWeather
  readonly onOpenWeather: (date: string) => void
}

/** Chips a cell lists before "+N more". */
export const WIDE_CELL_CHIPS = 3

export function MonthGridWide({
  anchorMs,
  selectedMs,
  todayMs,
  events,
  locale,
  colorOf,
  onSelectDay,
  onOpenEvent,
  weather,
  onOpenWeather,
}: MonthGridWideProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const weeks = useMemo(() => monthGrid(anchorMs), [anchorMs])
  const names = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: 'short' })
    return weekdayInitials(locale).map((_, index) => fmt.format(new Date(2026, 0, 5 + index)))
  }, [locale])
  return (
    <View style={styles.page}>
      <View style={[styles.frame, { borderColor: colors.border }]}>
        <View
          style={[
            styles.weekdays,
            { backgroundColor: colors.surface, borderBottomColor: colors.border },
          ]}
        >
          {names.map((name, index) => (
            <Text key={index} style={[styles.weekday, { color: colors.foregroundMuted }]}>
              {name}
            </Text>
          ))}
        </View>
        {weeks.map((week, row) => (
          <View
            key={week.days[0]?.dayMs}
            style={[
              styles.week,
              row > 0
                ? { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth }
                : null,
            ]}
          >
            {week.days.map((cell, col) => {
              const dayEvents = eventsOnDay(events, cell.dayMs)
              const today = isSameDay(cell.dayMs, todayMs)
              const selected = isSameDay(cell.dayMs, selectedMs)
              const sky = weather.days.get(dateOfDay(cell.dayMs))
              return (
                <View
                  key={cell.dayMs}
                  style={[
                    styles.cell,
                    col > 0
                      ? {
                          borderLeftColor: colors.border,
                          borderLeftWidth: StyleSheet.hairlineWidth,
                        }
                      : null,
                  ]}
                  testID={`calendar-day-${cell.dayMs}`}
                >
                  <View style={styles.head}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => onSelectDay(cell.dayMs)}
                      style={[styles.number, today ? { backgroundColor: colors.primary } : null]}
                    >
                      <Text
                        style={[
                          styles.numberText,
                          TABULAR,
                          {
                            color: today
                              ? colors.primaryForeground
                              : cell.inMonth
                                ? colors.foreground
                                : colors.foregroundDisabled,
                          },
                        ]}
                      >
                        {new Date(cell.dayMs).getDate()}
                      </Text>
                    </Pressable>
                    {sky === undefined ? null : (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('v2.calendarApp.weather.dayLabel', {
                          day: dateTitle(sky.date, locale),
                          condition: t(CONDITION_KEYS[sky.condition]),
                        })}
                        onPress={() => onOpenWeather(sky.date)}
                        hitSlop={SPACING.md}
                        testID={`calendar-weather-${sky.date}`}
                      >
                        <WeatherIcon condition={sky.condition} size={ICON.sm + SPACING.xs} />
                      </Pressable>
                    )}
                  </View>
                  {dayEvents.slice(0, WIDE_CELL_CHIPS).map((event) => (
                    <EventChip
                      key={`${event.calendarId}:${event.id}`}
                      event={event}
                      color={colorOf(event.calendarId)}
                      locale={locale}
                      showTime
                      onPress={onOpenEvent}
                    />
                  ))}
                  {dayEvents.length > WIDE_CELL_CHIPS ? (
                    <Pressable accessibilityRole="button" onPress={() => onSelectDay(cell.dayMs)}>
                      <Text style={[styles.more, { color: colors.foregroundMuted }]}>
                        {t('v2.calendarApp.more', { count: dayEvents.length - WIDE_CELL_CHIPS })}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              )
            })}
          </View>
        ))}
      </View>
      {weather.credit === null ? null : <WeatherCreditLine credit={weather.credit} />}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, gap: SPACING.md },
  frame: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADIUS.xl,
    overflow: 'hidden',
  },
  weekdays: {
    flexDirection: 'row',
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  weekday: {
    flex: 1,
    paddingHorizontal: SPACING.lg,
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  week: { flex: 1, flexDirection: 'row' },
  cell: { flex: 1, padding: SPACING.sm, gap: SPACING.xs, overflow: 'hidden' },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: SPACING.sm,
  },
  number: {
    alignSelf: 'flex-start',
    minWidth: 24,
    height: 24,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberText: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  more: {
    fontSize: TYPOGRAPHY.size.xs,
    fontWeight: TYPOGRAPHY.weight.medium,
    paddingHorizontal: SPACING.md,
  },
})
