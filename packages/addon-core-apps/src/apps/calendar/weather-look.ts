/**
 * weather-look — the ONE mapping from the hub's weather conditions to what the app draws: an icon of the shared
 * catalogue (by day or by night), the tone it is drawn in, and the word it goes by.
 */
import type { WeatherCondition } from './weather-types.js'

/** A theme colour: water is `info`, a storm `warning`, anything else is quiet. */
export type WeatherTone = 'info' | 'warning' | 'foregroundMuted'

export interface WeatherLook {
  readonly icon: string
  readonly tone: WeatherTone
}

interface ConditionLook {
  readonly day: string
  readonly night?: string
  readonly tone?: WeatherTone
}

const LOOKS: Readonly<Record<Exclude<WeatherCondition, 'unknown'>, ConditionLook>> = {
  clear: { day: 'sun', night: 'moon' },
  'mostly-clear': { day: 'cloud-sun', night: 'cloud-moon' },
  'partly-cloudy': { day: 'cloud-sun', night: 'cloud-moon' },
  cloudy: { day: 'cloudy' },
  fog: { day: 'cloud-fog' },
  haze: { day: 'cloud-fog' },
  drizzle: { day: 'cloud-drizzle', tone: 'info' },
  'light-rain': { day: 'cloud-rain', tone: 'info' },
  rain: { day: 'cloud-rain', tone: 'info' },
  'heavy-rain': { day: 'cloud-rain-wind', tone: 'info' },
  'rain-showers': { day: 'cloud-sun-rain', night: 'cloud-moon-rain', tone: 'info' },
  'freezing-rain': { day: 'cloud-hail', tone: 'info' },
  sleet: { day: 'cloud-hail', tone: 'info' },
  'light-snow': { day: 'cloud-snow', tone: 'info' },
  snow: { day: 'snowflake', tone: 'info' },
  'heavy-snow': { day: 'snowflake', tone: 'info' },
  'snow-showers': { day: 'cloud-snow', tone: 'info' },
  hail: { day: 'cloud-hail', tone: 'info' },
  thunderstorm: { day: 'cloud-lightning', tone: 'warning' },
  windy: { day: 'wind' },
}

/** The hub and this app are updated apart: a condition a newer hub adds is one this app does not know. */
function known(condition: WeatherCondition): WeatherCondition {
  return condition in CONDITION_KEYS ? condition : 'unknown'
}

/** `null` for a condition the source did not say: it is drawn as a dash. A source that does not say day or night means day. */
export function weatherLook(
  condition: WeatherCondition,
  isDay: boolean | null,
): WeatherLook | null {
  const sky = known(condition)
  if (sky === 'unknown') return null
  const { day, night = day, tone = 'foregroundMuted' } = LOOKS[sky]
  return { icon: isDay === false ? night : day, tone }
}

/** A chance of rain is told in the water's colour only where the sky brings water or a storm; a chance not given stays quiet. */
export function chanceTone(condition: WeatherCondition, chance: number | null): WeatherTone {
  const tone = weatherLook(condition, true)?.tone ?? 'foregroundMuted'
  return chance !== null && tone !== 'foregroundMuted' ? 'info' : 'foregroundMuted'
}

/** The key of the word of a condition. */
export function conditionKey(condition: WeatherCondition): string {
  return CONDITION_KEYS[known(condition)]
}

/** Literal keys, so the i18n guard sees each one. */
export const CONDITION_KEYS: Readonly<Record<WeatherCondition, string>> = {
  clear: 'v2.calendarApp.weather.condition.clear',
  'mostly-clear': 'v2.calendarApp.weather.condition.mostly-clear',
  'partly-cloudy': 'v2.calendarApp.weather.condition.partly-cloudy',
  cloudy: 'v2.calendarApp.weather.condition.cloudy',
  fog: 'v2.calendarApp.weather.condition.fog',
  haze: 'v2.calendarApp.weather.condition.haze',
  drizzle: 'v2.calendarApp.weather.condition.drizzle',
  'light-rain': 'v2.calendarApp.weather.condition.light-rain',
  rain: 'v2.calendarApp.weather.condition.rain',
  'heavy-rain': 'v2.calendarApp.weather.condition.heavy-rain',
  'rain-showers': 'v2.calendarApp.weather.condition.rain-showers',
  'freezing-rain': 'v2.calendarApp.weather.condition.freezing-rain',
  sleet: 'v2.calendarApp.weather.condition.sleet',
  'light-snow': 'v2.calendarApp.weather.condition.light-snow',
  snow: 'v2.calendarApp.weather.condition.snow',
  'heavy-snow': 'v2.calendarApp.weather.condition.heavy-snow',
  'snow-showers': 'v2.calendarApp.weather.condition.snow-showers',
  hail: 'v2.calendarApp.weather.condition.hail',
  thunderstorm: 'v2.calendarApp.weather.condition.thunderstorm',
  windy: 'v2.calendarApp.weather.condition.windy',
  unknown: 'v2.calendarApp.weather.condition.unknown',
}
