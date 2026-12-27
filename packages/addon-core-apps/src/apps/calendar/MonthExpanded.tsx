/**
 * MonthExpanded — the phone's expanded month: the weeks fill the height left on the screen, each day shows its number
 * and one chip per event (title only, in its calendar's colour). The number of chips follows the row the day really
 * has: fewer and "+N", never a cut chip. A tap anywhere on a day, chips included, asks the screen to open that day.
 */
import React, { useMemo, useState } from 'react'
import { PixelRatio, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { weekdayInitials } from './kit-parts.js'
import { useCalendarText, type CalendarText } from './use-calendar-text.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TABULAR, TYPOGRAPHY, withAlpha } from './tokens.js'
import { isSameDay, monthGrid } from './calendar-dates.js'
import { dayTitle } from './calendar-format.js'
import { eventsOnDay } from './calendar-layout.js'
import {
  CELL_GAP,
  CELL_PAD,
  DAY_NUMBER_SIZE,
  cellMetrics,
  chipLayout,
} from './calendar-month-chips.js'
import type { CalendarEvent } from './calendar-types.js'
import { EventChip } from './EventChip.js'
import type { CalendarWeather } from './use-weather-forecast.js'
import { CalendarWeatherCredit } from './CalendarWeatherCredit.js'
import { WeatherIcon } from './WeatherIcon.js'
import { conditionKey } from './weather-look.js'
import { dateOfDay } from './weather-model.js'

/** The size of the sky beside a day's number. */
const SKY = 12

export interface MonthExpandedProps {
  readonly anchorMs: number
  readonly selectedMs: number
  readonly todayMs: number
  readonly events: readonly CalendarEvent[]
  readonly locale: string
  readonly colorOf: (calendarId: string) => string
  readonly onOpenDay: (dayMs: number) => void
  readonly weather: CalendarWeather
}

export function MonthExpanded({
  anchorMs,
  selectedMs,
  todayMs,
  events,
  locale,
  colorOf,
  onOpenDay,
  weather,
}: MonthExpandedProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const weeks = useMemo(() => monthGrid(anchorMs), [anchorMs])
  const initials = useMemo(() => weekdayInitials(locale), [locale])
  const [gridHeight, setGridHeight] = useState(0)
  const metrics = cellMetrics(TYPOGRAPHY.size.xs, TYPOGRAPHY.size.sm, PixelRatio.getFontScale())
  const rowHeight = weeks.length === 0 ? 0 : gridHeight / weeks.length
  return (
    <View style={[styles.page, weather.credit === null ? null : styles.pageWithCredit]}>
      <View style={styles.weekdays}>
        {initials.map((letter, index) => (
          <Text key={index} style={[styles.weekday, { color: colors.foregroundMuted }]}>
            {letter}
          </Text>
        ))}
      </View>
      <View
        style={styles.grid}
        onLayout={(event: LayoutChangeEvent) => setGridHeight(event.nativeEvent.layout.height)}
      >
        {weeks.map((week) => (
          <View key={week.days[0]?.dayMs} style={[styles.week, { borderTopColor: colors.border }]}>
            {week.days.map((cell) => {
              const selected = isSameDay(cell.dayMs, selectedMs)
              const today = isSameDay(cell.dayMs, todayMs)
              const sky = weather.days.get(dateOfDay(cell.dayMs))
              const title =
                sky === undefined
                  ? dayTitle(cell.dayMs, locale)
                  : t('v2.calendarApp.weather.dayLabel', {
                      day: dayTitle(cell.dayMs, locale),
                      condition: t(conditionKey(sky.condition)),
                    })
              const dayEvents = eventsOnDay(events, cell.dayMs)
              // Until the grid has been measured nothing is drawn but the numbers: a first frame never shows a cut chip.
              const layout =
                rowHeight === 0
                  ? { shown: 0, more: 0 }
                  : chipLayout(dayEvents.length, rowHeight, metrics)
              return (
                <Pressable
                  key={cell.dayMs}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={dayLabel(title, dayEvents, t)}
                  onPress={() => onOpenDay(cell.dayMs)}
                  testID={`calendar-day-${cell.dayMs}`}
                  style={styles.cell}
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
                  {sky === undefined ? null : (
                    <View style={styles.sky}>
                      <WeatherIcon condition={sky.condition} size={SKY} />
                    </View>
                  )}
                  {dayEvents.slice(0, layout.shown).map((event) => (
                    <EventChip
                      key={`${event.calendarId}:${event.id}`}
                      event={event}
                      color={colorOf(event.calendarId)}
                      locale={locale}
                      lineHeight={metrics.chip}
                      compact
                    />
                  ))}
                  {layout.more > 0 ? (
                    <Text
                      style={[
                        styles.more,
                        { color: colors.foregroundMuted, lineHeight: metrics.more },
                      ]}
                      numberOfLines={1}
                    >
                      {t('v2.calendarApp.moreShort', { count: layout.more })}
                    </Text>
                  ) : null}
                </Pressable>
              )
            })}
          </View>
        ))}
      </View>
      {weather.credit === null ? null : (
        <View style={styles.credit}>
          <CalendarWeatherCredit weather={weather} locale={locale} oneLine />
        </View>
      )}
    </View>
  )
}

/** A day's spoken label: its date, then what is on it: the titles up to LABEL_TITLES, otherwise how many (the ones behind "+N" count). */
const LABEL_TITLES = 3
function dayLabel(
  day: string,
  dayEvents: readonly { readonly title: string }[],
  t: CalendarText,
): string {
  if (dayEvents.length === 0) return day
  if (dayEvents.length <= LABEL_TITLES)
    return t('v2.calendarApp.dayLabelTitles', {
      day,
      titles: dayEvents.map((event) => event.title).join(', '),
    })
  return t('v2.calendarApp.dayLabelCount', { day, count: dayEvents.length })
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: SPACING.sm, paddingBottom: SCREEN_GUTTER },
  // The credit is drawn in the gutter, so the weeks are as high as without it and no event line is lost to it.
  pageWithCredit: { paddingBottom: SPACING.sm },
  weekdays: { flexDirection: 'row', paddingVertical: SPACING.sm },
  weekday: {
    flex: 1,
    textAlign: 'center',
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  grid: { flex: 1 },
  week: { flex: 1, flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  cell: {
    flex: 1,
    minWidth: 0,
    paddingVertical: CELL_PAD,
    paddingHorizontal: SPACING.xs,
    gap: CELL_GAP,
    overflow: 'hidden',
  },
  number: {
    alignSelf: 'center',
    minWidth: DAY_NUMBER_SIZE,
    height: DAY_NUMBER_SIZE,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Beside the number and over its row, so no event line is lost to it.
  sky: {
    position: 'absolute',
    top: CELL_PAD,
    right: 0,
    height: DAY_NUMBER_SIZE,
    justifyContent: 'center',
  },
  credit: { paddingHorizontal: SPACING.md },
  numberText: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  more: {
    fontSize: TYPOGRAPHY.size.xs,
    fontWeight: TYPOGRAPHY.weight.medium,
    paddingLeft: SPACING.sm,
  },
})
