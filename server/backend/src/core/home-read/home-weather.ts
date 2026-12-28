/**
 * The weather of `home-read` (planning#1665): what the home reports now, and the forecast of today
 * or tomorrow for it or for a place the person sees. The two are kept apart: a thermometer at home
 * says nothing about another place, and what is true now is not said about tomorrow.
 */
import {
  DeviceType,
  type HomeAnswer,
  type HomeWeatherInput,
  type WeatherDay,
  type WeatherForecastAnswer,
  type WeatherPlace,
  type WeatherStatus,
  WeatherStationStatusSchema,
  WeatherStatusSchema,
} from '@dominevo/types'
import {
  answer,
  type NotRead,
  notRead,
  oldReading,
  reported,
  rounded,
  sentences,
  unreadOf,
} from './home-answer.js'
import { devicesHaving, noSuch } from './home-devices.js'
import { findNamed, type Named } from './home-names.js'
import { type DeviceRead, readStatuses } from './home-statuses.js'
import type { HomeReads } from './ports.js'

/** A name that is no place outdoors is often a room, whose temperature is not weather. */
const NOT_A_ROOM =
  'Leave the place out for the weather at home. For the temperature in a room, call home_devices with that room.'
const KMH_PER_MS = 3.6
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

type Ready = Extract<WeatherForecastAnswer, { state: 'ready' }>
type Weather = Pick<WeatherStatus, 'temperature' | 'humidity' | 'windSpeed' | 'pressure'> & {
  readonly condition: string | null
}
interface Reported {
  readonly source: string
  readonly weather: Weather
  /** Read too long ago to be the weather now. */
  readonly old: boolean
}
interface AtHome {
  readonly now: Reported | null
  /** Whether anything in the home reports the weather at all. */
  readonly hasSource: boolean
  readonly unread: readonly (NotRead | null)[]
}

export const WEATHER_CAPS = ['weather', 'weather-station']
const WEATHER_TYPES = [DeviceType.Weather, DeviceType.WeatherStation]

interface Source {
  readonly reported: Reported | null
  readonly unread: NotRead | null
}

function weatherOf({ statuses }: DeviceRead): (Weather & { lastFetchedAt: number }) | null {
  const weather = WeatherStatusSchema.safeParse(statuses['weather'])
  if (weather.success) return weather.data
  const station = WeatherStationStatusSchema.safeParse(statuses['weather-station'])
  return station.success ? { ...station.data, condition: null } : null
}

function sourceOf(read: DeviceRead, nowMs: number): Source {
  const source = read.device.name
  const weather = weatherOf(read)
  if (weather === null) {
    const missing = WEATHER_CAPS.map((cap) => notRead(read, cap)).find((item) => item !== null)
    return {
      reported: null,
      unread: missing ?? { name: source, reason: 'no_answer', sinceMs: null },
    }
  }
  const { condition, temperature, humidity, windSpeed, pressure, lastFetchedAt } = weather
  if ([condition, temperature, humidity, windSpeed, pressure].every((value) => value === null)) {
    return { reported: null, unread: { name: source, reason: 'not_reported', sinceMs: null } }
  }
  const unread = oldReading(source, lastFetchedAt, nowMs)
  return { reported: { source, weather, old: unread !== null }, unread }
}

/** What the devices of the home report now. */
async function atHome(reads: HomeReads, nowMs: number): Promise<AtHome> {
  const stations = await devicesHaving(reads, WEATHER_CAPS, WEATHER_TYPES)
  const read = await readStatuses(
    reads,
    stations.map((device) => ({ device, caps: WEATHER_CAPS })),
  )
  const sources = read.map((one) => sourceOf(one, nowMs))
  const answered = sources.filter((source) => source.reported !== null)
  const fresh = answered.filter((source) => source.unread === null)
  const from = fresh.length > 0 ? fresh : answered
  // A source that says the sky as well answers the question better than a station on the roof.
  const used = from.find((source) => source.reported?.weather.condition !== null) ?? from[0]
  return {
    now: used?.reported ?? null,
    hasSource: stations.length > 0,
    unread: sources.map((source) => source.unread),
  }
}

/** The date at the place, not where the hub is. */
function dateAt(ms: number, timeZone: string | null): string {
  return new Intl.DateTimeFormat('en-CA', {
    ...(timeZone !== null ? { timeZone } : {}),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms)
}

function dayOf(ready: Ready, tomorrow: boolean, nowMs: number): WeatherDay | null {
  const today = dateAt(nowMs, ready.place.timeZone)
  const wanted = tomorrow ? new Date(Date.parse(today) + DAY_MS).toISOString().slice(0, 10) : today
  return ready.forecast.daily?.find((day) => day.date === wanted) ?? null
}

async function readyForecast(reads: HomeReads, placeId: string | null): Promise<Ready | null> {
  // A person without the forecast, or a hub without a source: the weather now does not depend on it.
  const read = await reads.forecast(placeId).catch(() => null)
  return read?.state === 'ready' ? read : null
}

const kmh = (ms: number | null | undefined): number | null =>
  rounded(ms === null || ms === undefined ? null : ms * KMH_PER_MS)

const namedPlace = (place: WeatherPlace): Named => ({
  name: place.name ?? '',
  room: null,
  kindWords: [],
})

export async function homeWeather(
  reads: HomeReads,
  question: HomeWeatherInput,
  nowMs: number,
): Promise<HomeAnswer> {
  let placeId: string | null = null
  const asked = question.place
  if (asked !== undefined) {
    const saved = (await reads.weatherPlaces()).filter((place) => place.kind === 'saved')
    const [found] = findNamed(saved, asked, namedPlace).best
    if (found === undefined) {
      const none = noSuch('saved place', saved.map(namedPlace), asked)
      return answer({ count: 0, hint: `${none} ${NOT_A_ROOM}` })
    }
    placeId = found.id
  }
  const tomorrow = question.day === 'tomorrow'
  const [here, forecast] = await Promise.all([
    placeId === null && !tomorrow ? atHome(reads, nowMs) : null,
    readyForecast(reads, placeId),
  ])
  const current = forecast?.forecast.current ?? null
  const read = here?.now ?? null
  const home = read?.old === true && current !== null ? null : read
  const unread = unreadOf(here?.unread ?? [], nowMs)
  const day = forecast === null ? null : dayOf(forecast, tomorrow, nowMs)
  const now = tomorrow ? null : (home?.weather ?? current)
  const values = reported([
    ['condition', now?.condition ?? day?.condition, null],
    ['temperature', rounded(now?.temperature, 1), '°C'],
    ['temperature_min', rounded(day?.temperatureMin, 1), '°C'],
    ['temperature_max', rounded(day?.temperatureMax, 1), '°C'],
    ['rain_chance', rounded(day?.precipitationProbability), '%'],
    ['rain', rounded(day?.precipitation, 1), 'mm'],
    ['humidity', rounded(now?.humidity), '%'],
    ['wind', kmh(now === null ? day?.windSpeedMax : now.windSpeed), 'km/h'],
    ['pressure', rounded(now?.pressure), 'hPa'],
  ])
  const place = forecast?.place.name ?? home?.source ?? null
  if (values.length === 0) {
    return answer({
      place,
      count: 0,
      unread,
      hint: sentences(
        here?.hasSource === false && 'No weather source is set up in this home.',
        unread !== null && 'What reports the weather of this home could not be read right now.',
        'There is no forecast to read right now.',
      ),
    })
  }
  const used = day !== null || (home === null && forecast !== null)
  return answer({
    place,
    block: { type: 'values', values },
    unread,
    credit: used && forecast !== null ? creditOf(forecast) : null,
    hint: sentences(
      tomorrow && 'This is the forecast of tomorrow.',
      day === null && 'There is no forecast to read right now, only the weather now.',
      home?.old === true && 'What the home reports is not of now: see since when.',
      home === null &&
        unread !== null &&
        'What reports the weather of this home gave nothing of now: this is the forecast.',
      used &&
        forecast?.expired === true &&
        `The forecast is ${Math.floor(forecast.ageMs / HOUR_MS)} hours old.`,
    ),
  })
}

function creditOf({ source }: Ready): HomeAnswer['credit'] {
  const { shortText, url } = source.credit
  return { shortText, url }
}
