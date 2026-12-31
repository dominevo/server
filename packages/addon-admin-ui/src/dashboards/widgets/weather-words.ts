/**
 * The sky of a forecast in the words and the pictures the card of a weather device has: a forecast
 * says the same sky with more words.
 */
import {
  type UiTextFn,
  type WeatherSky,
  weatherConditionLabel,
  weatherSkyOf,
} from '@dominevo/ui-library'
import { cardWordOf as cardWord, type SkyPoint } from '../model/weather'

export type { SkyPoint }

/** Null when the source did not say. */
export function skyWord(point: SkyPoint, t: UiTextFn): string | null {
  const word = cardWord(point)
  return word === null ? null : weatherConditionLabel(word, t)
}

export function skyGlyph(point: SkyPoint): WeatherSky | null {
  const word = cardWord(point)
  return word === null ? null : weatherSkyOf(word)
}
