/**
 * CalendarWeatherCredit — the credit under the days that have weather, and at its end of when the forecast is once it is an
 * old one. Why it is old is said on the Weather page and over the hours of a day; here nothing asks for attention.
 */
import React from 'react'
import { useCalendarText } from './use-calendar-text.js'
import type { CalendarWeather } from './use-weather-forecast.js'
import { WeatherCreditLine } from './WeatherCreditLine.js'
import { ageText } from './weather-messages.js'

export interface CalendarWeatherCreditProps {
  readonly weather: CalendarWeather
  readonly locale: string
  /** Where a second line would take room from the events: the source is named in few words once there is an age to say. */
  readonly oneLine?: boolean
}

/** Nothing while no day of the view has a forecast. */
export function CalendarWeatherCredit({
  weather: { credit, old },
  locale,
  oneLine = false,
}: CalendarWeatherCreditProps): React.JSX.Element | null {
  const t = useCalendarText()
  if (credit === null) return null
  if (old === null) return <WeatherCreditLine credit={credit} />
  return (
    <WeatherCreditLine
      credit={oneLine ? { ...credit, text: credit.shortText } : credit}
      updated={ageText(old, locale, t)}
    />
  )
}
