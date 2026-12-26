import { describe, expect, it } from 'vitest'
import { parsePirateWeatherForecast } from '../parse-forecast.js'

const sec = (iso: string): number => Date.parse(iso) / 1_000
const ignore = (): void => undefined

/** One day of the answer, midnight in Rome, with the units of `units=si`. */
const MIDNIGHT = sec('2026-10-23T22:00:00Z')
const day = (time: number, over: Record<string, unknown> = {}) => ({
  time,
  icon: 'rain',
  temperatureMax: 0,
  temperatureMin: -999,
  sunriseTime: time + 25_200,
  sunsetTime: time + 61_200,
  ...over,
})

function parse(over: Record<string, unknown>, onIcon: (icon: string) => void = ignore) {
  return parsePirateWeatherForecast(
    { timezone: 'Europe/Rome', hourly: { data: [] }, daily: { data: [] }, ...over },
    'UTC',
    onIcon,
  )
}

it('days keep their date in the zone of the place over the end of summer time', () => {
  // The 25th has 25 hours, so the 26th starts at 23:00 UTC.
  const starts = [MIDNIGHT, MIDNIGHT + 86_400, MIDNIGHT + 86_400 + 90_000]
  expect(parse({ daily: { data: starts.map((t) => day(t)) } })?.daily?.map((d) => d.date)).toEqual([
    '2026-10-24',
    '2026-10-25',
    '2026-10-26',
  ])
})

describe('units and missing values', () => {
  it('-999 and absent are null, zero is zero, fractions and lengths reach the base unit', () => {
    const parsed = parse({
      hourly: {
        data: [
          {
            time: MIDNIGHT,
            icon: 'clear-night',
            temperature: 0,
            humidity: 0.78,
            visibility: 4.48,
            windSpeed: -999,
            precipIntensity: 0,
            precipProbability: 0,
          },
        ],
      },
      daily: { data: [day(MIDNIGHT, { snowAccumulation: 2, liquidAccumulation: 0.1 })] },
    })
    expect(parsed?.hourly?.[0]).toMatchObject({
      condition: 'clear',
      isDay: false,
      temperature: 0,
      humidity: 78,
      visibility: 4_480,
      windSpeed: null,
      windGust: null,
      precipitation: 0,
      precipitationProbability: 0,
    })
    expect(parsed?.daily?.[0]).toMatchObject({
      temperatureMax: 0,
      temperatureMin: null,
      // 0.1 cm of rain and 2 cm of snow, ten of snow to one of water.
      precipitation: 3,
      snowfall: 0.02,
      precipitationProbability: null,
    })
  })

  it('water nobody measured is unknown, not a dry day', () => {
    expect(parse({ daily: { data: [day(MIDNIGHT)] } })?.daily?.[0]).toMatchObject({
      precipitation: null,
      snowfall: null,
    })
  })
})

it('the strongest wind and gust of a day come from its hours, and only from all of them', () => {
  const hours = Array.from({ length: 24 }, (_, i) => ({
    time: MIDNIGHT + i * 3_600,
    windSpeed: i,
    windGust: i * 2,
  }))
  // The service's own daily figures are averages.
  const mean = { windSpeed: 5, windGust: 9 }
  const days = { data: [day(MIDNIGHT, mean), day(MIDNIGHT + 86_400, mean)] }
  const strongest = (data: unknown[]) =>
    parse({ hourly: { data }, daily: days })?.daily?.map((d) => [d.windSpeedMax, d.windGustMax])
  expect(strongest(hours)).toEqual([
    [23, 46],
    [null, null],
  ])
  expect(strongest(hours.slice(3))).toEqual([
    [null, null],
    [null, null],
  ])
})

it('an icon without a half of the day follows the sun, an unknown one is reported', () => {
  const icons: string[] = []
  const at = (hour: number, icon: string) => ({ time: MIDNIGHT + hour * 3_600, icon })
  const parsed = parse(
    {
      hourly: { data: [at(3, 'rain'), at(12, 'rain'), at(13, 'frogs-day')] },
      daily: { data: [day(MIDNIGHT)] },
    },
    (icon) => icons.push(icon),
  )
  expect(parsed?.hourly?.map((h) => [h.condition, h.isDay])).toEqual([
    ['rain', false],
    ['rain', true],
    ['unknown', true],
  ])
  expect(icons).toEqual(['frogs-day'])
})

it('alerts keep a web address only; none now is an empty list, not said is null', () => {
  const alert = {
    title: 'Winter storm',
    severity: 'Moderate',
    time: MIDNIGHT,
    expires: -999,
    description: 'Snow',
    uri: 'javascript:alert(1)',
  }
  expect(parse({ alerts: [alert] })?.alerts).toEqual([
    {
      title: 'Winter storm',
      severity: 'moderate',
      startMs: MIDNIGHT * 1_000,
      endMs: null,
      description: 'Snow',
      url: null,
    },
  ])
  expect(parse({ alerts: [] })?.alerts).toEqual([])
  expect(parse({})?.alerts).toBeNull()
})

it('an answer that is no forecast is refused', () => {
  expect(parsePirateWeatherForecast({ detail: 'Forbidden' }, 'UTC', ignore)).toBeNull()
})
