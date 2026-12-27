/** WeatherStaleLine — the warning over a forecast that was not refreshed: why, and how old it is. */
import React from 'react'
import { useKitTheme } from '@dominevo/viewer-kit'
import { CalendarNoticeLine } from './CalendarNoticeLine.js'
import { useCalendarText } from './use-calendar-text.js'
import { staleText } from './weather-messages.js'
import { staleOf } from './weather-model.js'
import type { WeatherReady } from './weather-types.js'

export interface WeatherStaleLineProps {
  readonly answer: WeatherReady
  readonly locale: string
}

export function WeatherStaleLine({
  answer,
  locale,
}: WeatherStaleLineProps): React.JSX.Element | null {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const stale = staleOf(answer)
  if (stale === null) return null
  return (
    <CalendarNoticeLine
      card
      tone={colors.warning}
      text={staleText(stale, answer, locale, t)}
      testID="weather-stale"
    />
  )
}
