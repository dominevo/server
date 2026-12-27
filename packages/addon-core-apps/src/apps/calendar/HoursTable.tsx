/** HoursTable — the hours of one day as rows: hour, sky, temperature, chance of rain, wind. A value not given is a dash. */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Section, useKitTheme } from '@dominevo/viewer-kit'
import { ICON, SPACING, TABULAR, TYPOGRAPHY } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'
import { WeatherIcon } from './WeatherIcon.js'
import { degrees, percent, timeInZone, windKmh } from './weather-format.js'
import { chanceTone } from './weather-look.js'
import type { WeatherHour } from './weather-types.js'

export interface HoursTableProps {
  readonly hours: readonly WeatherHour[]
  readonly locale: string
  readonly timeZone: string
}

export function HoursTable({ hours, locale, timeZone }: HoursTableProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const line = { borderBottomColor: colors.borderSubtle }
  const head = [styles.head, { color: colors.foregroundMuted }]
  return (
    <Section testID="weather-hours">
      <View style={[styles.row, styles.headRow, line]}>
        <Text style={[head, styles.hour]}>{t('v2.calendarApp.weather.table.hour')}</Text>
        <View style={styles.icon} />
        <Text style={[head, styles.temperature]}>
          {t('v2.calendarApp.weather.table.temperature')}
        </Text>
        <Text style={[head, styles.chance]}>{t('v2.calendarApp.weather.table.rain')}</Text>
        <Text style={[head, styles.wind]}>{t('v2.calendarApp.weather.table.wind')}</Text>
      </View>
      {hours.map((hour, index) => (
        <View
          key={hour.startMs}
          style={[styles.row, index === hours.length - 1 ? styles.lastRow : line]}
        >
          <Text style={[styles.cell, styles.hour, TABULAR, { color: colors.foreground }]}>
            {timeInZone(hour.startMs, locale, timeZone)}
          </Text>
          <View style={styles.icon}>
            <WeatherIcon condition={hour.condition} isDay={hour.isDay} size={ICON.md} />
          </View>
          <Text
            style={[
              styles.cell,
              styles.temperature,
              styles.strong,
              TABULAR,
              { color: colors.foreground },
            ]}
          >
            {degrees(hour.temperature, locale)}
          </Text>
          <Text
            style={[
              styles.cell,
              styles.chance,
              TABULAR,
              { color: colors[chanceTone(hour.condition, hour.precipitationProbability)] },
            ]}
          >
            {percent(hour.precipitationProbability, locale)}
          </Text>
          <Text style={[styles.cell, styles.wind, TABULAR, { color: colors.foregroundMuted }]}>
            {windKmh(hour.windSpeed, locale)}
          </Text>
        </View>
      ))}
    </Section>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    minHeight: 36,
    paddingHorizontal: SPACING.xl,
    borderBottomWidth: 1,
  },
  headRow: { minHeight: 28 },
  lastRow: { borderBottomWidth: 0 },
  head: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.regular },
  cell: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.regular },
  strong: { fontWeight: TYPOGRAPHY.weight.medium },
  hour: { width: 66 },
  icon: { width: 24, alignItems: 'center' },
  temperature: { width: 48, textAlign: 'right' },
  chance: { width: 58, textAlign: 'right' },
  wind: { flex: 1, textAlign: 'right' },
})
