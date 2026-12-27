/** Invented forecasts for the weather specs: every field a source may leave out starts as `null`. */
import type { WeatherDay, WeatherHour, WeatherPlace, WeatherReady } from '../weather-types.js'

export const HOUR_MS = 3_600_000

export const HOME: WeatherPlace = {
  id: 'home',
  kind: 'home',
  owner: 'house',
  name: null,
  region: null,
  country: null,
  timeZone: 'Europe/Rome',
  hasPosition: true,
}
export const HOUSE_PLACE: WeatherPlace = {
  id: 'h1',
  kind: 'saved',
  owner: 'house',
  name: 'Northport',
  region: 'North Shore',
  country: 'Exampleland',
  timeZone: 'Europe/Rome',
  hasPosition: true,
}
export const OWN_PLACE: WeatherPlace = {
  id: 'm1',
  kind: 'saved',
  owner: 'mine',
  name: 'Westhaven',
  region: null,
  country: 'Exampleland',
  timeZone: 'America/New_York',
  hasPosition: true,
}

export function hour(startMs: number, patch: Partial<WeatherHour> = {}): WeatherHour {
  return {
    startMs,
    condition: 'cloudy',
    isDay: true,
    temperature: null,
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
    precipitation: null,
    precipitationProbability: null,
    ...patch,
  }
}

export function day(date: string, patch: Partial<WeatherDay> = {}): WeatherDay {
  return {
    date,
    condition: 'cloudy',
    temperatureMax: null,
    temperatureMin: null,
    precipitation: null,
    precipitationProbability: null,
    snowfall: null,
    windSpeedMax: null,
    windGustMax: null,
    windBearing: null,
    uvIndexMax: null,
    sunriseMs: null,
    sunsetMs: null,
    ...patch,
  }
}

export interface ReadyPatch extends Partial<Omit<WeatherReady, 'forecast'>> {
  readonly forecast?: Partial<WeatherReady['forecast']>
}

export function ready({ forecast, ...patch }: ReadyPatch = {}): WeatherReady {
  return {
    state: 'ready',
    place: HOME,
    source: {
      id: 's',
      name: 'Example source',
      credit: {
        text: 'Weather data by Example.org',
        shortText: 'Example.org',
        url: 'https://example.org/',
      },
    },
    fetchedAtMs: Date.UTC(2026, 11, 14, 13, 20),
    ageMs: 10 * 60_000,
    refreshFailure: null,
    waitsForTurnUntilMs: null,
    expired: false,
    nextPrecipitation: { state: 'unknown' },
    ...patch,
    forecast: { current: null, hourly: null, daily: null, alerts: null, ...forecast },
  }
}
