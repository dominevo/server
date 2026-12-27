/**
 * The sky of a forecast in the words and the pictures the card of a weather device has: a forecast
 * says the same sky with more words.
 */
import type { WeatherCondition } from '@dominevo/types'
import {
  type UiTextFn,
  weatherConditionLabel,
  type WeatherSky,
  weatherSkyOf,
} from '@dominevo/ui-library'

type Sky = Exclude<WeatherCondition, 'unknown'>

const CARD_WORDS: Readonly<Record<Sky, string>> = {
  clear: 'sunny',
  'mostly-clear': 'sunny',
  'partly-cloudy': 'partlycloudy',
  cloudy: 'cloudy',
  fog: 'fog',
  haze: 'fog',
  drizzle: 'rainy',
  'light-rain': 'rainy',
  rain: 'rainy',
  'heavy-rain': 'pouring',
  'rain-showers': 'rainy',
  'freezing-rain': 'rainy',
  sleet: 'snowy-rainy',
  'light-snow': 'snowy',
  snow: 'snowy',
  'heavy-snow': 'snowy',
  'snow-showers': 'snowy',
  hail: 'hail',
  thunderstorm: 'lightning',
  windy: 'windy',
}

export interface SkyPoint {
  readonly condition: WeatherCondition
  /** Null when the source does not say whether the sun is up. */
  readonly isDay: boolean | null
}

function cardWord({ condition, isDay }: SkyPoint): string | null {
  if (condition === 'unknown') return null
  const word = CARD_WORDS[condition]
  return word === 'sunny' && isDay === false ? 'clear-night' : word
}

/** Null when the source did not say. */
export function skyWord(point: SkyPoint, t: UiTextFn): string | null {
  const word = cardWord(point)
  return word === null ? null : weatherConditionLabel(word, t)
}

export function skyGlyph(point: SkyPoint): WeatherSky | null {
  const word = cardWord(point)
  return word === null ? null : weatherSkyOf(word)
}
