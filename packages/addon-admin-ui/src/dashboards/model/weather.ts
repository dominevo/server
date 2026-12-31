/** What a forecast says at a moment. Pure: the web widget and the phone's read it the same. */
import {
  type DisplayPreference,
  formatReading,
  type WeatherCondition,
  type WeatherForecastAnswer,
  type WeatherHour,
  type WeatherNextPrecipitation,
} from '@dominevo/types'
import type { GridSize } from './layout'

const HOUR_MS = 3_600_000

export const hoursShown = ({ w }: GridSize): number => (w >= 6 ? 8 : w >= 4 ? 5 : 3)

/** "12°" in the scale of the person; a dash for what the source did not say. */
export function degreesOf(celsius: number | null, preference: DisplayPreference): string {
  if (celsius === null) return '—'
  return `${formatReading({ value: celsius, quantity: 'temperature', precision: 0, preference }).text}°`
}

export interface HoursAhead {
  /** The hours that are not over. */
  readonly ahead: readonly WeatherHour[]
  readonly isOver: boolean
  /** Nobody should take it for the weather of now. */
  readonly isOld: boolean
  readonly ageHours: number
}

/** `tooOld`: the forecast is older than the hub believes it. */
export function hoursAhead(
  hourly: readonly WeatherHour[] | null,
  now: number,
  age: number,
  tooOld: boolean,
): HoursAhead {
  // An hour stays until it is over.
  const ahead = (hourly ?? []).filter(({ startMs }) => startMs + HOUR_MS > now)
  const isOver = ahead.length === 0 && hourly !== null && hourly.length > 0
  const isOld = tooOld || (isOver && age >= HOUR_MS)
  return { ahead, isOver, isOld, ageHours: Math.floor(age / HOUR_MS) }
}

type Kind = 'rain' | 'snow'

export interface PrecipitationWords {
  readonly word: `${Kind}From` | `${Kind}Now` | `${Kind}Until`
  /** The moment the words name. */
  readonly atMs?: number
}

/** Null when none is expected, the source does not say, or it is over. */
export function precipitationOf(
  next: WeatherNextPrecipitation,
  now: number,
): PrecipitationWords | null {
  if (next.state !== 'expected') return null
  const { kind, startMs, endMs } = next
  if (startMs > now) return { word: `${kind}From`, atMs: startMs }
  if (endMs === null) return { word: `${kind}Now` }
  return endMs > now ? { word: `${kind}Until`, atMs: endMs } : null
}

type NotReady = Exclude<WeatherForecastAnswer, { readonly state: 'ready' }>
type Unavailable = Extract<NotReady, { readonly state: 'unavailable' }>
/** `needs-update`: the hub is older than the widget. */
export type NotReadyAnswer = NotReady | { readonly state: 'needs-update' }
export type NotReadyReason =
  | Exclude<NotReady, Unavailable>['state']
  | 'needs-update'
  | Unavailable['reason']

export const reasonOf = (answer: NotReadyAnswer): NotReadyReason =>
  answer.state === 'unavailable' ? answer.reason : answer.state

type Sky = Exclude<WeatherCondition, 'unknown'>

/** The words of the card of a weather device: a forecast says the same sky with more of them. */
const CARD_WORDS = {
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
} as const satisfies Readonly<Record<Sky, string>>

export type CardWord = (typeof CARD_WORDS)[Sky] | 'clear-night'

export interface SkyPoint {
  readonly condition: WeatherCondition
  /** Null when the source does not say whether the sun is up. */
  readonly isDay: boolean | null
}

/** Null when the source did not say. */
export function cardWordOf({ condition, isDay }: SkyPoint): CardWord | null {
  if (condition === 'unknown') return null
  const word = CARD_WORDS[condition]
  return word === 'sunny' && isDay === false ? 'clear-night' : word
}
