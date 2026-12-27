/** WeatherFacts — the four numbers of a day, in the kit's stat tiles: rain, wind, UV index, sunset. A missing one is a dash. */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { StatTile, useKitTheme } from '@dominevo/viewer-kit'
import { SPACING, TYPOGRAPHY } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'
import { amountLabel, timeInZone, whole, windKmhValue } from './weather-format.js'
import { UV_KEYS } from './weather-messages.js'
import { uvLevelOf } from './weather-model.js'
import type { WeatherDay } from './weather-types.js'

interface FactProps {
  readonly icon: string
  readonly label: string
  readonly value: string | null
  readonly unit?: string
  readonly note: string
  readonly testID: string
}

function Fact({ note, ...tile }: FactProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <StatTile {...tile}>
      <Text style={[styles.note, { color: colors.foregroundMuted }]} numberOfLines={2}>
        {note}
      </Text>
    </StatTile>
  )
}

export interface WeatherFactsProps {
  readonly day: WeatherDay
  readonly locale: string
  readonly timeZone: string
}

export function WeatherFacts({ day, locale, timeZone }: WeatherFactsProps): React.JSX.Element {
  const t = useCalendarText()
  const none = t('v2.calendarApp.weather.fact.none')
  const wind = windKmhValue(day.windSpeedMax, locale)
  const uv = uvLevelOf(day.uvIndexMax)
  return (
    <View style={styles.facts}>
      <View style={styles.pair}>
        <Fact
          icon="droplets"
          label={t('v2.calendarApp.weather.fact.rain')}
          value={whole(day.precipitationProbability, locale)}
          unit="%"
          note={
            amountLabel(day.precipitation, locale) ?? t('v2.calendarApp.weather.fact.rainNoAmount')
          }
          testID="weather-fact-rain"
        />
        <Fact
          icon="wind"
          label={t('v2.calendarApp.weather.fact.wind')}
          value={wind}
          unit="km/h"
          note={wind === null ? none : t('v2.calendarApp.weather.fact.windMax')}
          testID="weather-fact-wind"
        />
      </View>
      <View style={styles.pair}>
        <Fact
          icon="sun"
          label={t('v2.calendarApp.weather.fact.uv')}
          value={whole(day.uvIndexMax, locale)}
          note={uv === null ? none : t(UV_KEYS[uv])}
          testID="weather-fact-uv"
        />
        <Fact
          icon="sunset"
          label={t('v2.calendarApp.weather.fact.sunset')}
          value={day.sunsetMs === null ? null : timeInZone(day.sunsetMs, locale, timeZone)}
          note={
            day.sunriseMs === null
              ? none
              : t('v2.calendarApp.weather.fact.sunrise', {
                  time: timeInZone(day.sunriseMs, locale, timeZone),
                })
          }
          testID="weather-fact-sunset"
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  facts: { gap: SPACING.md },
  pair: { flexDirection: 'row', gap: SPACING.md },
  note: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.regular },
})
