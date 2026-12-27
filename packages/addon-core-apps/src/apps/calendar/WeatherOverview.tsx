/** WeatherOverview — a forecast as the Weather page draws it: now, today's numbers, the next hours, the days to come. */
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Icon, Section, useKitTheme } from '@dominevo/viewer-kit'
import { CONTROL, ICON, SPACING, TABULAR, TYPOGRAPHY } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'
import { WeatherCreditLine } from './WeatherCreditLine.js'
import { WeatherFacts } from './WeatherFacts.js'
import { WeatherIcon } from './WeatherIcon.js'
import {
  MISSING,
  dateTitle,
  degrees,
  hourInZone,
  percent,
  shortDateTitle,
} from './weather-format.js'
import { chanceTone, conditionKey } from './weather-look.js'
import { precipitationText, updatedText } from './weather-messages.js'
import {
  dateInZone,
  daysAfter,
  momentOf,
  nowOf,
  precipitationLine,
  staleOf,
  zoneOf,
} from './weather-model.js'
import type { WeatherDay, WeatherHour, WeatherReady } from './weather-types.js'

export interface WeatherOverviewProps {
  /** As it stands now (`answerAt`): nothing that passed is in it. */
  readonly answer: WeatherReady
  readonly locale: string
  readonly onOpenDay: (date: string) => void
}

export function WeatherOverview({
  answer,
  locale,
  onOpenDay,
}: WeatherOverviewProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const { forecast, source, fetchedAtMs } = answer
  const nowMs = momentOf(answer)
  const timeZone = zoneOf(answer)
  const today = dateInZone(nowMs, timeZone)
  const day = forecast.daily?.find((entry) => entry.date === today)
  const days = daysAfter(forecast.daily, today)
  const hours = forecast.hourly ?? []
  return (
    <>
      <NowRow answer={answer} day={day} locale={locale} timeZone={timeZone} />
      <WeatherCreditLine
        credit={source.credit}
        updated={staleOf(answer) === null ? updatedText(fetchedAtMs, nowMs, locale, t) : undefined}
      />
      {day === undefined ? null : (
        // Not a bare `Section`: its body has no height of its own inside a scroller on a phone.
        <View style={styles.today}>
          <Text style={[styles.todayTitle, { color: colors.foregroundSubtle }]}>
            {t('v2.calendarApp.weather.today')}
          </Text>
          <WeatherFacts day={day} locale={locale} timeZone={timeZone} />
        </View>
      )}
      {hours.length === 0 ? null : (
        <Section title={t('v2.calendarApp.weather.nextHours')}>
          <HourStrip hours={hours} locale={locale} timeZone={timeZone} />
        </Section>
      )}
      {days.length === 0 ? null : (
        <Section title={t('v2.calendarApp.weather.nextDays')}>
          {days.map((entry, index) => (
            <DayRow
              key={entry.date}
              day={entry}
              locale={locale}
              last={index === days.length - 1}
              onOpen={onOpenDay}
            />
          ))}
        </Section>
      )}
    </>
  )
}

interface NowRowProps extends Omit<WeatherOverviewProps, 'onOpenDay'> {
  readonly day: WeatherDay | undefined
  readonly timeZone: string
}

function NowRow({ answer, day, locale, timeZone }: NowRowProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const now = nowOf(answer)
  const rain = precipitationLine(answer.nextPrecipitation, momentOf(answer), timeZone)
  const detail =
    now === null
      ? null
      : now.forecastForMs !== null
        ? t('v2.calendarApp.weather.forecastFor', {
            hour: hourInZone(now.forecastForMs, locale, timeZone),
          })
        : rain === null
          ? null
          : precipitationText(rain, locale, timeZone, t)
  return (
    <View style={styles.now} testID="weather-now">
      {now === null ? null : (
        <WeatherIcon condition={now.condition} isDay={now.isDay} size={CONTROL.md} />
      )}
      <Text style={[styles.big, TABULAR, { color: colors.foreground }]}>
        {now === null ? MISSING : degrees(now.temperature, locale)}
      </Text>
      <View style={styles.words}>
        <Text style={[styles.condition, { color: colors.foreground }]}>
          {now === null ? t('v2.calendarApp.weather.noReading') : t(conditionKey(now.condition))}
        </Text>
        {detail === null ? null : (
          <Text style={[styles.detail, { color: colors.foregroundMuted }]}>{detail}</Text>
        )}
      </View>
      {day === undefined ? null : (
        <>
          <Text style={[styles.low, TABULAR, { color: colors.foregroundMuted }]}>
            {degrees(day.temperatureMin, locale)}
          </Text>
          <Text style={[styles.high, TABULAR, { color: colors.foreground }]}>
            {degrees(day.temperatureMax, locale)}
          </Text>
        </>
      )}
    </View>
  )
}

interface HourStripProps {
  readonly hours: readonly WeatherHour[]
  readonly locale: string
  readonly timeZone: string
}

function HourStrip({ hours, locale, timeZone }: HourStripProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    // scroll-inset-ok: a horizontal strip inside the page, which clears the bar itself
    <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="weather-strip">
      {hours.map((hour) => (
        <View key={hour.startMs} style={styles.stripCell}>
          <Text style={[styles.stripHour, TABULAR, { color: colors.foregroundMuted }]}>
            {hourInZone(hour.startMs, locale, timeZone)}
          </Text>
          <WeatherIcon condition={hour.condition} isDay={hour.isDay} size={ICON.lg} />
          <Text style={[styles.stripDegrees, TABULAR, { color: colors.foreground }]}>
            {degrees(hour.temperature, locale)}
          </Text>
          <Text
            style={[
              styles.stripChance,
              TABULAR,
              { color: colors[chanceTone(hour.condition, hour.precipitationProbability)] },
            ]}
          >
            {percent(hour.precipitationProbability, locale)}
          </Text>
        </View>
      ))}
    </ScrollView>
  )
}

interface DayRowProps {
  readonly day: WeatherDay
  readonly locale: string
  readonly last: boolean
  readonly onOpen: (date: string) => void
}

function DayRow({ day, locale, last, onOpen }: DayRowProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const low = degrees(day.temperatureMin, locale)
  const high = degrees(day.temperatureMax, locale)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('v2.calendarApp.weather.open', {
        day: dateTitle(day.date, locale),
        condition: t(conditionKey(day.condition)),
        low,
        high,
      })}
      onPress={() => onOpen(day.date)}
      testID={`weather-day-${day.date}`}
      style={[
        styles.dayRow,
        last ? null : { borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
      ]}
    >
      <Text style={[styles.dayName, TABULAR, { color: colors.foreground }]}>
        {shortDateTitle(day.date, locale)}
      </Text>
      <View style={styles.dayIcon}>
        <WeatherIcon condition={day.condition} size={ICON.md} />
      </View>
      <Text
        style={[
          styles.dayChance,
          TABULAR,
          { color: colors[chanceTone(day.condition, day.precipitationProbability)] },
        ]}
      >
        {percent(day.precipitationProbability, locale)}
      </Text>
      <View style={styles.spacer} />
      <Text style={[styles.dayDegrees, TABULAR, { color: colors.foregroundMuted }]}>{low}</Text>
      <Text style={[styles.dayDegrees, styles.strong, TABULAR, { color: colors.foreground }]}>
        {high}
      </Text>
      <Icon name="chevron-right" size={ICON.md} color={colors.foregroundSubtle} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  today: { gap: SPACING.md },
  /** As the kit's `Section` writes its title. */
  todayTitle: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    paddingHorizontal: SPACING.xs,
  },
  now: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  big: { fontSize: TYPOGRAPHY.size.xxxl, fontWeight: TYPOGRAPHY.weight.bold },
  words: { flex: 1, minWidth: 0, gap: SPACING.xs },
  condition: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.medium },
  detail: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.regular },
  low: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.regular },
  high: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.medium },
  stripCell: { width: 56, paddingVertical: SPACING.lg, alignItems: 'center', gap: SPACING.md },
  stripHour: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.regular },
  stripDegrees: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  stripChance: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.regular },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    minHeight: CONTROL.lg,
    paddingLeft: SPACING.xl,
    paddingRight: SPACING.lg,
  },
  dayName: { width: 62, fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.regular },
  dayIcon: { width: 24, alignItems: 'center' },
  dayChance: {
    width: 54,
    textAlign: 'right',
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.regular,
  },
  dayDegrees: {
    width: 38,
    textAlign: 'right',
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.regular,
  },
  strong: { fontWeight: TYPOGRAPHY.weight.medium },
  spacer: { flex: 1 },
})
