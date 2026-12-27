/** WeatherIcon — the glyph of a condition in its tone; a condition the source did not say is a dash as wide as the glyph. */
import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { TYPOGRAPHY } from './tokens.js'
import { MISSING } from './weather-format.js'
import { weatherLook } from './weather-look.js'
import type { WeatherCondition } from './weather-types.js'

export interface WeatherIconProps {
  readonly condition: WeatherCondition
  /** Absent for a whole day, which is drawn by day. */
  readonly isDay?: boolean | null
  readonly size: number
}

export function WeatherIcon({
  condition,
  isDay = true,
  size,
}: WeatherIconProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const look = weatherLook(condition, isDay)
  if (look === null)
    return (
      <Text style={[styles.missing, { width: size, color: colors.foregroundMuted }]}>
        {MISSING}
      </Text>
    )
  return <Icon name={look.icon} size={size} color={colors[look.tone]} />
}

const styles = StyleSheet.create({
  missing: { textAlign: 'center', fontSize: TYPOGRAPHY.size.xs },
})
