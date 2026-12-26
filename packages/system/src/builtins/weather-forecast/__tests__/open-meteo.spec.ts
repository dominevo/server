import { describe, expect, it } from 'vitest'
import {
  createOpenMeteoSource,
  OPEN_METEO_SOURCE_ID,
  parseOpenMeteoForecast,
  parseOpenMeteoPlaces,
} from '../open-meteo.js'
import { LANDMARK, recordingLogger } from './support.js'

const sec = (iso: string): number => Date.parse(iso) / 1_000

/** The service cuts every day at midnight under the ONE offset of the moment of the request. */
function answerFrom(firstMidnight: string, offsetSec: number, days: number) {
  const start = sec(firstMidnight)
  return {
    utc_offset_seconds: offsetSec,
    current: { time: start, weather_code: 0, is_day: 0, temperature_2m: 0 },
    hourly: {
      time: Array.from({ length: days * 24 }, (_, i) => start + i * 3_600),
      temperature_2m: [0, null],
      precipitation: [0, null],
      precipitation_probability: [0, null],
      weather_code: [61, null],
      is_day: [1, null],
    },
    daily: {
      time: Array.from({ length: days }, (_, i) => start + i * 86_400),
      weather_code: [71],
      snowfall_sum: [2.5, 0, null],
      precipitation_sum: [0, null],
      sunrise: [start + 25_200, 0],
      sunset: [start + 61_200, 0],
    },
  }
}
const ignore = (): void => undefined

describe('the days of the built-in source', () => {
  it('keep their dates past the end of summer time (Rome, 25 October 2026)', () => {
    const parsed = parseOpenMeteoForecast(answerFrom('2026-10-23T22:00:00Z', 7_200, 4), ignore)
    expect(parsed?.daily?.map((d) => d.date)).toEqual([
      '2026-10-24',
      '2026-10-25',
      '2026-10-26',
      '2026-10-27',
    ])
  })

  it('and past its start (Rome, 29 March 2026)', () => {
    const parsed = parseOpenMeteoForecast(answerFrom('2026-03-27T23:00:00Z', 3_600, 3), ignore)
    expect(parsed?.daily?.map((d) => d.date)).toEqual(['2026-03-28', '2026-03-29', '2026-03-30'])
  })

  it('and far from Greenwich, on both sides', () => {
    const auckland = parseOpenMeteoForecast(answerFrom('2026-01-09T11:00:00Z', 46_800, 1), ignore)
    const honolulu = parseOpenMeteoForecast(answerFrom('2026-01-10T10:00:00Z', -36_000, 1), ignore)
    expect(auckland?.daily?.[0]?.date).toBe('2026-01-10')
    expect(honolulu?.daily?.[0]?.date).toBe('2026-01-10')
  })
})

describe('unknown and zero', () => {
  it('a missing value is null and a zero stays zero', () => {
    const answer = answerFrom('2026-01-10T00:00:00Z', 0, 3)
    const hourly = {
      ...answer.hourly,
      // The first value of these two is the one of the hour before the answer starts.
      precipitation: [7, 0, null],
      precipitation_probability: [70, 0, null],
    }
    const parsed = parseOpenMeteoForecast({ ...answer, hourly }, ignore)
    const [dry, silent] = parsed?.hourly ?? []
    expect(dry).toMatchObject({
      isDay: true,
      temperature: 0,
      precipitation: 0,
      precipitationProbability: 0,
      windSpeed: null,
    })
    expect(silent).toMatchObject({
      condition: 'unknown',
      isDay: null,
      temperature: null,
      precipitation: null,
      precipitationProbability: null,
    })
    expect(parsed?.daily?.map((d) => d.snowfall)).toEqual([0.025, 0, null])
    expect(parsed?.daily?.map((d) => d.precipitation)).toEqual([0, null, null])
    // A day the sun does not rise is not a sunrise in 1970.
    expect(parsed?.daily?.[1]).toMatchObject({ sunriseMs: null, sunsetMs: null })
    expect(parsed?.alerts).toBeNull()
  })

  it('an answer that is no forecast is refused', () => {
    expect(parseOpenMeteoForecast({ error: true, reason: 'x' }, ignore)).toBeNull()
  })
})

describe('a value of the hour before belongs to that hour', () => {
  /** `count` hours from an instant, each value its own index; codes as given. */
  function hoursFrom(startIso: string, count: number, codes: readonly number[]) {
    const answer = answerFrom(startIso, 7_200, 1)
    const values = Array.from({ length: count }, (_, i) => i)
    const hourly = {
      time: values.map((i) => sec(startIso) + i * 3_600),
      weather_code: codes,
      temperature_2m: values,
      wind_speed_10m: values,
      precipitation: values,
      precipitation_probability: values,
      wind_gusts_10m: values,
      uv_index: values,
    }
    return { ...answer, hourly }
  }

  it('water, chance, gusts and UV move one hour back, the readings of an instant stay', () => {
    const parsed = parseOpenMeteoForecast(hoursFrom('2026-01-10T00:00:00Z', 3, []), ignore)
    const rows = parsed?.hourly?.map((h) => [
      h.temperature,
      h.windSpeed,
      h.precipitation,
      h.precipitationProbability,
      h.windGust,
      h.uvIndex,
    ])
    // The last hour ends after the answer does: unknown, not zero.
    expect(rows).toEqual([
      [0, 0, 1, 1, 1, 1],
      [1, 1, 2, 2, 2, 2],
      [2, 2, null, null, null, null],
    ])
  })

  it('a code of rain or snow moves with its water, a code of the sky stays', () => {
    // Clear, rain fallen 0-1, fog at 2, snow fallen 2-3, cloudy at 4, rain fallen 4-5.
    const codes = [0, 61, 45, 73, 3, 61]
    const parsed = parseOpenMeteoForecast(hoursFrom('2026-01-10T00:00:00Z', 6, codes), ignore)
    expect(parsed?.hourly?.map((h) => h.condition)).toEqual([
      'light-rain',
      'fog',
      'snow',
      'cloudy',
      'light-rain',
      'unknown',
    ])
  })

  it('over both changes of the clocks in Rome', () => {
    for (const change of ['2026-10-25T01:00:00Z', '2026-03-29T01:00:00Z']) {
      const start = new Date(Date.parse(change) - 2 * 3_600_000).toISOString()
      const parsed = parseOpenMeteoForecast(hoursFrom(start, 5, []), ignore)
      const at = parsed?.hourly?.find((h) => h.startMs === Date.parse(change))
      expect([at?.temperature, at?.precipitation], change).toEqual([2, 3])
    }
  })

  it('a gap in the hours is not bridged', () => {
    const answer = hoursFrom('2026-01-10T00:00:00Z', 3, [])
    const [first = 0, , third = 0] = answer.hourly.time
    const parsed = parseOpenMeteoForecast(
      { ...answer, hourly: { ...answer.hourly, time: [first, third, third + 3_600] } },
      ignore,
    )
    expect(parsed?.hourly?.map((h) => h.precipitation)).toEqual([null, 2, null])
  })
})

function source(reply: () => Response) {
  const lines: string[] = []
  const calls: { url: URL; agent: string | null }[] = []
  const provider = createOpenMeteoSource({
    fetchFn: (input, init) => {
      calls.push({
        url: new URL(String(input)),
        agent: new Headers(init?.headers).get('user-agent'),
      })
      return Promise.resolve(reply())
    },
    logger: recordingLogger(lines),
    now: () => 0,
  })
  const ask = () => provider.getForecast({ sourceId: OPEN_METEO_SOURCE_ID, position: LANDMARK })
  return { lines, calls, provider, ask }
}

describe('the request', () => {
  it('goes to the fixed host with a rounded position and a generic agent', async () => {
    const { calls, ask } = source(() => new Response('{}'))
    expect(await ask()).toEqual({ ok: false, reason: 'bad-answer' })
    const [call] = calls
    expect(call?.url.origin).toBe('https://api.open-meteo.com')
    expect(call?.url.searchParams.get('latitude')).toBe('48.86')
    expect(call?.url.searchParams.get('longitude')).toBe('2.29')
    expect(call?.url.searchParams.get('wind_speed_unit')).toBe('ms')
    expect(call?.agent).toBe('Dominevo-Weather/1')
  })

  it('an unknown code is unknown and is logged once', async () => {
    const body = answerFrom('2026-01-10T00:00:00Z', 0, 1)
    const { lines, ask } = source(() =>
      Response.json({ ...body, hourly: { ...body.hourly, weather_code: [42, 42] } }),
    )
    const answer = await ask()
    await ask()
    expect(answer.ok && answer.forecast.hourly?.[0]?.condition).toBe('unknown')
    expect(lines.filter((l) => l.includes('42'))).toHaveLength(1)
  })

  it('names what a refusal asked for', async () => {
    const { ask } = source(
      () => new Response('slow down', { status: 429, headers: { 'retry-after': '120' } }),
    )
    expect(await ask()).toEqual({ ok: false, reason: 'rate-limited', retryAfterMs: 120_000 })
  })
})

it('a found place is rounded, with region and country apart; one without a zone is left out', () => {
  const hit = { name: 'Paris', latitude: 48.85341, longitude: 2.3488 }
  expect(
    parseOpenMeteoPlaces({
      results: [{ ...hit, timezone: 'Europe/Paris', admin1: '', country: 'France' }, hit],
    }),
  ).toEqual([
    {
      name: 'Paris',
      region: null,
      country: 'France',
      latitude: 48.85,
      longitude: 2.35,
      timeZone: 'Europe/Paris',
    },
  ])
  // The service leaves `results` out when nothing matched.
  expect(parseOpenMeteoPlaces({ generationtime_ms: 1 })).toEqual([])
})
