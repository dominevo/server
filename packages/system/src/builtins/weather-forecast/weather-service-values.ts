/** One value or one list of the weather service, out of a kept forecast. `null` = not known (D393). */
import {
  localDateOf,
  type ServiceArgs,
  type ServiceRow,
  type ServiceScalar,
  type WeatherCondition,
  type WeatherDay,
  type WeatherForecastData,
  type WeatherHour,
} from '@dominevo/types'
import { isWet } from './next-precipitation.js'
import { WEATHER_DAY_OFFSETS, WEATHER_HOUR_SPANS } from './weather-service.js'

const HOUR_MS = 60 * 60 * 1_000
const DAY_MS = 24 * HOUR_MS

export interface ForecastMoment {
  readonly forecast: WeatherForecastData
  readonly nowMs: number
  /** Of the place: it decides where a day starts. */
  readonly timeZone: string
}

type Rain = Pick<WeatherHour, 'precipitation' | 'precipitationProbability'>

/** Every one of them, or nothing: a hole in a forecast is not "none". */
function allKnown(values: readonly (number | null)[]): readonly number[] | null {
  const known = values.filter((value) => value !== null)
  return known.length === values.length && known.length > 0 ? known : null
}

function hoursAhead({ forecast, nowMs }: ForecastMoment): readonly WeatherHour[] {
  return (forecast.hourly ?? []).filter((hour) => hour.startMs + HOUR_MS > nowMs)
}

/** The hours of the span, or `null` when the forecast does not reach its end. */
function hoursOf(moment: ForecastMoment, hours: number): readonly WeatherHour[] | null {
  const span = hoursAhead(moment).slice(0, hours)
  return span.length === hours ? span : null
}

function dateIn({ nowMs, timeZone }: ForecastMoment, days: number): string {
  const [year = 0, month = 1, day = 1] = localDateOf(nowMs, timeZone).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day) + days * DAY_MS).toISOString().slice(0, 10)
}

function dayOf(moment: ForecastMoment, when: ServiceScalar | undefined): WeatherDay | null {
  const offset = Object.entries(WEATHER_DAY_OFFSETS).find(([name]) => name === when)?.[1]
  if (offset === undefined) return null
  const date = dateIn(moment, offset)
  return moment.forecast.daily?.find((day) => day.date === date) ?? null
}

function rainOf(moment: ForecastMoment, when: ServiceScalar | undefined): readonly Rain[] | null {
  const hours = Object.entries(WEATHER_HOUR_SPANS).find(([name]) => name === when)?.[1]
  if (hours !== undefined) return hoursOf(moment, hours)
  const day = dayOf(moment, when)
  return day === null ? null : [day]
}

const known = (condition: WeatherCondition | undefined): string | null =>
  condition === undefined || condition === 'unknown' ? null : condition

/** The reading of now; once it is an hour old, the hour now running tells more. */
function nowOf(
  moment: ForecastMoment,
): Pick<WeatherHour, 'condition' | 'temperature' | 'humidity' | 'windSpeed' | 'uvIndex'> | null {
  const { current } = moment.forecast
  if (current !== null && moment.nowMs - current.atMs < HOUR_MS) return current
  const [hour] = hoursAhead(moment)
  return hour !== undefined && hour.startMs <= moment.nowMs ? hour : current
}

/** `undefined`: the service has no such value. */
export function weatherValue(
  moment: ForecastMoment,
  value: string,
  args: ServiceArgs,
): ServiceScalar | null | undefined {
  const { when } = args
  switch (value) {
    case 'now.temperature':
      return nowOf(moment)?.temperature ?? null
    case 'now.condition':
      return known(nowOf(moment)?.condition)
    case 'now.humidity':
      return nowOf(moment)?.humidity ?? null
    case 'now.windSpeed':
      return nowOf(moment)?.windSpeed ?? null
    case 'now.uvIndex':
      return nowOf(moment)?.uvIndex ?? null
    case 'day.max':
      return dayOf(moment, when)?.temperatureMax ?? null
    case 'day.min':
      return dayOf(moment, when)?.temperatureMin ?? null
    case 'rain.chance': {
      const chances = allKnown(rainOf(moment, when)?.map((r) => r.precipitationProbability) ?? [])
      return chances === null ? null : Math.max(...chances)
    }
    case 'rain.amount': {
      const amounts = allKnown(rainOf(moment, when)?.map((r) => r.precipitation) ?? [])
      return amounts === null ? null : Number(amounts.reduce((sum, mm) => sum + mm, 0).toFixed(1))
    }
    case 'rain.expected': {
      const wet = rainOf(moment, when)?.map(isWet) ?? []
      if (wet.includes(true)) return true
      return wet.length === 0 || wet.includes(null) ? null : false
    }
    default:
      return undefined
  }
}

/** `undefined`: the service has no such list. `null`: the source does not offer it. */
export function weatherRows(
  moment: ForecastMoment,
  list: string,
  limit: number,
): ServiceRow[] | null | undefined {
  if (list === 'hours') {
    if (moment.forecast.hourly === null) return null
    return hoursAhead(moment)
      .slice(0, limit)
      .map((hour) => ({
        startMs: hour.startMs,
        temperature: hour.temperature,
        rain: hour.precipitation,
        rainChance: hour.precipitationProbability,
        condition: known(hour.condition),
      }))
  }
  if (list !== 'days') return undefined
  if (moment.forecast.daily === null) return null
  const today = dateIn(moment, 0)
  return moment.forecast.daily
    .filter((day) => day.date >= today)
    .slice(0, limit)
    .map((day) => ({
      date: day.date,
      max: day.temperatureMax,
      min: day.temperatureMin,
      rain: day.precipitation,
      rainChance: day.precipitationProbability,
      condition: known(day.condition),
    }))
}
