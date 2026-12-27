/**
 * DayWeather — the weather of one day beside its title: icon, lowest and highest. It is a button that opens the hours of
 * that day, taller to the finger than it looks.
 */
import React from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { ICON, SPACING, TABULAR, TYPOGRAPHY } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'
import { WeatherIcon } from './WeatherIcon.js'
import { dateTitle, degrees } from './weather-format.js'
import { CONDITION_KEYS } from './weather-look.js'
import type { WeatherDay } from './weather-types.js'

export interface DayWeatherProps {
  /** Absent when the source does not know this day: nothing is drawn. */
  readonly day: WeatherDay | undefined
  readonly locale: string
  readonly onOpen: (date: string) => void
}

export function DayWeather({ day, locale, onOpen }: DayWeatherProps): React.JSX.Element | null {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  if (day === undefined) return null
  const low = degrees(day.temperatureMin, locale)
  const high = degrees(day.temperatureMax, locale)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('v2.calendarApp.weather.open', {
        day: dateTitle(day.date, locale),
        condition: t(CONDITION_KEYS[day.condition]),
        low,
        high,
      })}
      onPress={() => onOpen(day.date)}
      hitSlop={SPACING.lg}
      testID={`calendar-weather-${day.date}`}
      style={styles.weather}
    >
      <WeatherIcon condition={day.condition} size={ICON.sm + SPACING.xs} />
      <Text style={[styles.low, TABULAR, { color: colors.foregroundMuted }]}>{low}</Text>
      <Text style={[styles.high, TABULAR, { color: colors.foreground }]}>{high}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  weather: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  low: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.regular },
  high: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
