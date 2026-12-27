/**
 * The next rain or snow, from the hourly rows (planning#1660). Looked for over the next day; once
 * found, its end is looked for in every hour known.
 */
import type { WeatherCondition, WeatherHour, WeatherNextPrecipitation } from '@dominevo/types'

const HOUR_MS = 60 * 60 * 1_000
const LOOK_AHEAD_MS = 24 * HOUR_MS
/** What the services themselves round to: less is a trace nobody opens an umbrella for. */
const WET_FROM_MM = 0.1
const LIKELY_FROM_PERCENT = 50

const SNOW: ReadonlySet<WeatherCondition> = new Set([
  'light-snow',
  'snow',
  'heavy-snow',
  'snow-showers',
])

/** `null`: the hour, or the day, does not say how much falls. */
export function isWet({
  precipitation,
  precipitationProbability: chance,
}: Pick<WeatherHour, 'precipitation' | 'precipitationProbability'>): boolean | null {
  if (chance !== null && chance < LIKELY_FROM_PERCENT) return false
  return precipitation === null ? null : precipitation >= WET_FROM_MM
}

function highest(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null)
  return known.length === 0 ? null : Math.max(...known)
}

export function nextPrecipitationOf(
  hourly: readonly WeatherHour[] | null,
  nowMs: number,
): WeatherNextPrecipitation {
  const ahead = (hourly ?? []).filter((hour) => hour.startMs + HOUR_MS > nowMs)
  const near = ahead.filter((hour) => hour.startMs < nowMs + LOOK_AHEAD_MS)
  const start = near.findIndex((hour) => isWet(hour) === true)
  const first = near[start]
  if (first === undefined) {
    // "None" is said only as far as the hours say it without a gap.
    const gap = near.findIndex((hour) => isWet(hour) === null)
    const lastKnown = (gap === -1 ? near : near.slice(0, gap)).at(-1)
    return lastKnown === undefined
      ? { state: 'unknown' }
      : { state: 'none', untilMs: lastKnown.startMs + HOUR_MS }
  }
  const rest = ahead.slice(start)
  const stop = rest.findIndex((hour) => isWet(hour) !== true)
  const spell = stop === -1 ? rest : rest.slice(0, stop)
  const after = rest[stop]
  const snowy = spell.filter((hour) => SNOW.has(hour.condition)).length
  const amount = spell.reduce((sum, hour) => sum + (hour.precipitation ?? 0), 0)
  return {
    state: 'expected',
    kind: snowy * 2 > spell.length ? 'snow' : 'rain',
    startMs: first.startMs,
    // An hour that does not say is not a dry one.
    endMs: after === undefined || isWet(after) === null ? null : after.startMs,
    probability: highest(spell.map((hour) => hour.precipitationProbability)),
    amount: Number(amount.toFixed(1)),
  }
}
