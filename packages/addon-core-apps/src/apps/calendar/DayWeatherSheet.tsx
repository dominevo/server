/**
 * DayWeatherSheet — the hours of one day at one place: the day in a line, its four numbers, a row per hour, and who the
 * forecast comes from. The hours are those of the date in the zone of the place. Where the source stops, it says from when.
 */
import React from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { EmptyState, SheetHeader, SheetModal, SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import { HoursTable } from './HoursTable.js'
import { CONTROL, RADIUS, SPACING, TABULAR, TYPOGRAPHY } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'
import { useWeatherForecast } from './use-weather-forecast.js'
import { WeatherCreditLine } from './WeatherCreditLine.js'
import { WeatherFacts } from './WeatherFacts.js'
import { WeatherIcon } from './WeatherIcon.js'
import { WeatherProblem } from './WeatherProblem.js'
import { WeatherStaleLine } from './WeatherStaleLine.js'
import { dateTitle, degrees, hourInZone } from './weather-format.js'
import { CONDITION_KEYS } from './weather-look.js'
import { placeName, updatedText } from './weather-messages.js'
import { dateOfDay, hoursNeeded, hoursOfDate, staleOf, valuesEndMs } from './weather-model.js'
import type { WeatherDay, WeatherReady } from './weather-types.js'

export interface DayWeatherSheetProps {
  /** The date shown, or `null` when the sheet is closed. */
  readonly date: string | null
  readonly placeId: string
  readonly nowMs: number
  readonly locale: string
  readonly onClose: () => void
}

export function DayWeatherSheet({
  date,
  placeId,
  nowMs,
  locale,
  onClose,
}: DayWeatherSheetProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const today = dateOfDay(nowMs)
  const read = useWeatherForecast(
    date === null
      ? null
      : { placeId, from: date, to: date, days: 1, hours: hoursNeeded(date, today) },
  )
  const title = date === null ? t('v2.calendarApp.weather.title') : dateTitle(date, locale)
  const answer = read.data
  return (
    <SheetModal
      visible={date !== null}
      onClose={onClose}
      dialogLabel={title}
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.background, paddingBottom: insets.bottom + SPACING.xl },
      ]}
    >
      {date === null ? null : (
        <>
          <SheetHeader title={title} onClose={onClose} testID="weather-day-header" />
          {answer === undefined ? (
            read.isError ? (
              <WeatherProblem answer={undefined} onRetry={read.refetch} />
            ) : (
              <View testID="weather-day-loading">
                <SkeletonBox style={styles.skeleton} />
              </View>
            )
          ) : answer.state === 'ready' ? (
            <DayWeatherBody answer={answer} date={date} nowMs={nowMs} locale={locale} />
          ) : (
            <WeatherProblem answer={answer} onRetry={read.refetch} />
          )}
        </>
      )}
    </SheetModal>
  )
}

interface DayWeatherBodyProps {
  readonly answer: WeatherReady
  readonly date: string
  readonly nowMs: number
  readonly locale: string
}

function DayWeatherBody({ answer, date, nowMs, locale }: DayWeatherBodyProps): React.JSX.Element {
  const t = useCalendarText()
  const { forecast, place, source, fetchedAtMs } = answer
  const day = forecast.daily?.find((entry) => entry.date === date)
  // The hub reads the home in its own zone, so a forecast without one does not happen; the phone's is then the best guess.
  const timeZone = place.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  return (
    <>
      <WeatherStaleLine answer={answer} locale={locale} />
      {day === undefined ? (
        <EmptyState
          fill={false}
          icon="cloud"
          title={t('v2.calendarApp.weather.dayMissing.title')}
          body={t('v2.calendarApp.weather.dayMissing.body')}
          testID="weather-day-missing"
        />
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          testID="weather-day-scroll"
        >
          <DaySummary day={day} place={placeName(place, t)} locale={locale} />
          <WeatherFacts day={day} locale={locale} timeZone={timeZone} />
          <DayHours answer={answer} date={date} locale={locale} timeZone={timeZone} />
        </ScrollView>
      )}
      <WeatherCreditLine
        credit={source.credit}
        updated={staleOf(answer) === null ? updatedText(fetchedAtMs, nowMs, locale, t) : undefined}
      />
    </>
  )
}

interface DaySummaryProps {
  readonly day: WeatherDay
  readonly place: string
  readonly locale: string
}

function DaySummary({ day, place, locale }: DaySummaryProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const known = day.temperatureMin !== null || day.temperatureMax !== null
  return (
    <View style={styles.summary}>
      {day.condition === 'unknown' ? null : (
        <WeatherIcon condition={day.condition} size={CONTROL.md} />
      )}
      <View style={styles.words}>
        <Text style={[styles.condition, { color: colors.foreground }]}>
          {t(CONDITION_KEYS[day.condition])}
        </Text>
        <Text style={[styles.place, { color: colors.foregroundMuted }]} numberOfLines={1}>
          {place}
        </Text>
      </View>
      {known ? (
        <>
          <Text style={[styles.low, TABULAR, { color: colors.foregroundMuted }]}>
            {degrees(day.temperatureMin, locale)}
          </Text>
          <Text style={[styles.high, TABULAR, { color: colors.foreground }]}>
            {degrees(day.temperatureMax, locale)}
          </Text>
        </>
      ) : null}
    </View>
  )
}

interface DayHoursProps extends Omit<DayWeatherBodyProps, 'nowMs'> {
  readonly timeZone: string
}

function DayHours({ answer, date, locale, timeZone }: DayHoursProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const hours = hoursOfDate(answer.forecast.hourly, date, timeZone)
  const endMs = valuesEndMs(hours, date, timeZone)
  const note =
    hours.length === 0
      ? t('v2.calendarApp.weather.hours.none')
      : endMs === null
        ? null
        : t('v2.calendarApp.weather.hours.until', { hour: hourInZone(endMs, locale, timeZone) })
  return (
    <>
      {hours.length === 0 ? null : <HoursTable hours={hours} locale={locale} timeZone={timeZone} />}
      {note === null ? null : (
        <Text style={[styles.note, { color: colors.foregroundMuted }]} testID="weather-hours-note">
          {note}
        </Text>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  sheet: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.xl,
    gap: SPACING.lg,
    maxHeight: '92%',
  },
  scroll: { flexShrink: 1 },
  content: { gap: SPACING.lg },
  skeleton: { height: CONTROL.lg * 6, borderRadius: RADIUS.xl },
  summary: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  words: { flex: 1, minWidth: 0, gap: SPACING.xs },
  condition: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.medium },
  place: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.regular },
  low: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.regular },
  high: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.medium },
  note: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.regular,
    paddingHorizontal: SPACING.xs,
  },
})
