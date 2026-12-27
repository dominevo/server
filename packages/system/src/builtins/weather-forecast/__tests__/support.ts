import {
  type IScopedLogger,
  type IWeatherForecastSourceProvider,
  makeInMemoryRecords,
  type SiteLocationStatus,
  type WeatherForecastData,
  type WeatherHour,
  type WeatherPosition,
  type WeatherSourceForecastResult,
  type WeatherSourceInfo,
  type WeatherSourceSearchResult,
} from '@dominevo/types'
import { ForecastCache } from '../forecast-cache.js'
import { createForgetPlaces } from '../forget-places.js'
import { createPlaceLocator } from '../place-locator.js'
import { PlaceSearch } from '../place-search.js'
import { WeatherPlacesStore } from '../places-store.js'
import { weatherRecordKinds } from '../record-kinds.js'
import { SourceDirectory } from '../source-directory.js'
import { createWeatherForecastAdminProvider } from '../weather-forecast-admin-provider.js'
import { createWeatherForecastProvider } from '../weather-forecast-provider.js'
import { createWeatherServiceSource, itemsToAnnounce } from '../weather-service-source.js'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE

/** Every line as one string, `meta` and `tags` included: what a log store would keep. */
export function recordingLogger(lines: string[]): IScopedLogger {
  const line =
    (level: string) =>
    (message: string, extra?: unknown): void => {
      lines.push(`${level} ${message} ${JSON.stringify(extra ?? {})}`)
    }
  const logger: IScopedLogger = {
    debug: line('debug'),
    info: line('info'),
    warn: line('warn'),
    error: line('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

export function hourOf(startMs: number, over: Partial<WeatherHour> = {}): WeatherHour {
  return {
    startMs,
    condition: 'clear',
    isDay: true,
    temperature: 10,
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
    precipitation: 0,
    precipitationProbability: 0,
    ...over,
  }
}

/** A forecast told apart by its temperature. */
export function forecastOf(startMs: number, temperature: number): WeatherForecastData {
  return {
    current: null,
    hourly: Array.from({ length: 48 }, (_, i) => hourOf(startMs + i * HOUR, { temperature })),
    daily: null,
    alerts: null,
  }
}

export interface FakeSource {
  readonly provider: IWeatherForecastSourceProvider
  readonly asked: WeatherPosition[]
  answer: () => Promise<WeatherSourceForecastResult>
  search: () => Promise<WeatherSourceSearchResult>
  info: WeatherSourceInfo
  list: () => Promise<readonly WeatherSourceInfo[]>
}

export function fakeSource(id: string, answer: FakeSource['answer']): FakeSource {
  const asked: WeatherPosition[] = []
  const source: FakeSource = {
    asked,
    answer,
    search: () => Promise.resolve({ ok: false, reason: 'not-usable' }),
    info: {
      id,
      name: id.toUpperCase(),
      offers: { current: true, hourly: true, daily: true, alerts: false },
      findsPlaces: false,
      daysAhead: 16,
      credit: { text: `Weather data by ${id}`, shortText: id, url: `https://${id}.example.test/` },
      requestsPerDay: 600,
      blocked: null,
    },
    list: () => Promise.resolve([source.info]),
    provider: {
      listSources: () => source.list(),
      getForecast: ({ position }) => {
        asked.push(position)
        return source.answer()
      },
      searchPlaces: () => source.search(),
    },
  }
  return source
}

/** The Eiffel Tower, finer than what may leave the hub. */
export const LANDMARK = { latitude: 48.85837, longitude: 2.294481, timeZone: 'Europe/Paris' }

export async function makeRig(
  options: { readonly mem?: ReturnType<typeof makeInMemoryRecords> } = {},
) {
  const clock = { now: Date.UTC(2026, 5, 10, 9) }
  const now = () => clock.now
  const lines: string[] = []
  const logger = recordingLogger(lines)
  const mem = options.mem ?? makeInMemoryRecords('weather-forecast')
  await mem.records.declare(weatherRecordKinds)
  let degrees = 20
  const ok = (): Promise<WeatherSourceForecastResult> =>
    Promise.resolve({
      ok: true,
      forecast: forecastOf(clock.now, (degrees += 1)),
      expiresAtMs: null,
    })
  const first = fakeSource('first', ok)
  const second = fakeSource('second', ok)
  const directory = new SourceDirectory({
    holders: () => [
      { addonId: 'built-in', provider: first.provider },
      { addonId: 'other', provider: second.provider },
    ],
    choice: mem.records.kind(weatherRecordKinds.choice),
    defaultSourceId: 'built-in:first',
  })
  const site: { status: () => Promise<SiteLocationStatus> } = {
    status: () =>
      Promise.resolve({
        location: {
          latitude: LANDMARK.latitude,
          longitude: LANDMARK.longitude,
          source: 'operator-set',
          updatedAt: 0,
        },
        timeZone: LANDMARK.timeZone,
        derivationAttemptedAt: null,
        derivationError: null,
      }),
  }
  let ids = 0
  const places = new WeatherPlacesStore(
    {
      people: mem.records.kind(weatherRecordKinds['person-places']),
      house: mem.records.kind(weatherRecordKinds['house-places']),
    },
    () => `place-${String((ids += 1))}`,
    now,
  )
  const locator = createPlaceLocator({ places, siteLocation: () => site.status(), logger })
  /** The items a service reader was told of, and `null` for all of them. */
  const woken: (string | null)[] = []
  const changed = (item: string | null): void => {
    woken.push(item)
  }
  const forecasts = new ForecastCache({
    directory,
    rows: mem.records.kind(weatherRecordKinds.forecasts),
    logger,
    now,
    housePositions: async () => (await places.list('house')).length + 1,
    refreshed: (spot) => {
      void itemsToAnnounce(spot, { places, locator }).then((items) => items.forEach(changed))
    },
  })
  const forget = createForgetPlaces({
    places,
    forecasts,
    siteLocation: () => site.status(),
    logger,
  })
  const person = createWeatherForecastProvider({
    places,
    forecasts,
    search: new PlaceSearch({ directory, logger, now }),
    forget,
    locator,
    personalPlaceChanged: () => changed(null),
    now,
  })
  const admin = createWeatherForecastAdminProvider({
    directory,
    forecasts,
    places,
    forget,
    logger,
    changed,
  })
  const service = createWeatherServiceSource({ places, forecasts, directory, locator, now })
  return {
    clock,
    lines,
    mem,
    ok,
    first,
    second,
    directory,
    forecasts,
    person,
    admin,
    service,
    woken,
    site,
  }
}
