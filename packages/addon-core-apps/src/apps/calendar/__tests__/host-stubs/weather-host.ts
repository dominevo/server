/** The Calendar app with its providers over the fake host, and a hub that holds the weather of the days around today. */
import { render } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { CalendarDayProvider } from '../../calendar-day-context.js'
import { CalendarNotifyProvider } from '../../calendar-notify-context.js'
import { CalendarPrefsProvider } from '../../calendar-prefs-context.js'
import { CalendarSectionsProvider } from '../../calendar-sections-context.js'
import { CalendarSections } from '../../CalendarSections.js'
import { startOfDay } from '../../calendar-dates.js'
import { WeatherProvider } from '../../weather-context.js'
import { dateOfDay } from '../../weather-model.js'
import { WeatherPlacesScreen } from '../../WeatherPlacesScreen.js'
import type { WeatherPlace, WeatherReady } from '../../weather-types.js'
import { HOME, HOUR_MS, HOUSE_PLACE, OWN_PLACE, day, hour, ready } from '../weather-fixtures.js'
import { host } from './fake-host.js'

export type View = ReturnType<typeof render>

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
export const dayStart = (offset: number): number => {
  const today = new Date()
  return startOfDay(
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12).getTime(),
  )
}
export const dateAt = (offset: number): string => dateOfDay(dayStart(offset))

/** Today and the four days after it, and the hours from now to the end of tomorrow. */
export function forecast(
  place: WeatherPlace = HOME,
  patch: Partial<WeatherReady> = {},
): WeatherReady {
  const running = Math.floor(Date.now() / HOUR_MS) * HOUR_MS
  return ready({
    place: { ...place, timeZone: ZONE },
    // The hub's own two numbers: when it asked the source, and how long ago that was.
    fetchedAtMs: Date.now() - (patch.ageMs ?? 10 * 60_000),
    forecast: {
      current: {
        atMs: Date.now(),
        condition: 'clear',
        isDay: true,
        temperature: 11.4,
        apparentTemperature: null,
        dewPoint: null,
        humidity: null,
        pressure: null,
        windSpeed: null,
        windGust: null,
        windBearing: null,
        cloudCover: null,
        uvIndex: null,
        visibility: null,
      },
      daily: [0, 1, 2, 3, 4].map((offset) =>
        day(dateAt(offset), {
          condition: offset === 1 ? 'rain' : 'clear',
          temperatureMin: 5 + offset,
          temperatureMax: 15 + offset,
          precipitationProbability: 10,
        }),
      ),
      hourly: Array.from({ length: 48 }, (_, index) =>
        hour(running + index * HOUR_MS, { temperature: 10, precipitationProbability: 20 }),
      ).filter((entry) => entry.startMs < dayStart(2)),
    },
    ...patch,
  })
}

export function hubHasWeather(extra: Record<string, unknown> = {}): void {
  host.hub = {
    'calendarsRead.listCalendars': [
      {
        id: 'hub:family',
        name: 'Family',
        source: 'addon',
        enabled: true,
        writes: ['create', 'update', 'delete'],
        color: '#336699',
        defaultColor: '#336699',
        visible: true,
      },
    ],
    'calendarsRead.listEvents': [
      {
        id: 'e1',
        calendarId: 'hub:family',
        title: 'Meeting',
        startMs: dayStart(0) + 10 * HOUR_MS,
        endMs: dayStart(0) + 11 * HOUR_MS,
      },
    ],
    'weatherForecast.listPlaces': [HOME, HOUSE_PLACE, OWN_PLACE],
    'weatherForecast.getForecast': forecast(),
    ...extra,
  }
}

const around = (root: ReactNode): ReactNode =>
  createElement(
    CalendarPrefsProvider,
    null,
    createElement(
      CalendarNotifyProvider,
      null,
      createElement(
        CalendarSectionsProvider,
        null,
        createElement(CalendarDayProvider, null, createElement(WeatherProvider, null, root)),
      ),
    ),
  )
export const mountApp = (): View => render(around(createElement(CalendarSections)))
export const mountPlaces = (): View => render(around(createElement(WeatherPlacesScreen)))

export const weatherCalls = (): readonly string[] =>
  host.calls.map((call) => call.name).filter((name) => name.startsWith('weather'))
export const inputsOf = (name: string): readonly unknown[] =>
  host.calls.filter((call) => call.name === name).map((call) => call.input)
