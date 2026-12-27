/**
 * `weather-forecast`, for a person. The router decides WHO may call (the `weather.view` feature) and
 * stamps the caller; everything here is keyed by that stamp, never by an input.
 */
import {
  type IWeatherForecastProvider,
  localDateOf,
  WEATHER_BELIEVED_MS,
  type WeatherForecastAnswer,
  type WeatherForecastData,
  type WeatherRefreshFailure,
} from '@dominevo/types'
import type { ForecastCache } from './forecast-cache.js'
import { forecastForPlace } from './forecast-for-place.js'
import type { ForgetPlaces } from './forget-places.js'
import { nextPrecipitationOf } from './next-precipitation.js'
import type { PlaceSearch } from './place-search.js'
import { homeView, type PlaceLocator, type PlaceRefusal, savedPlaceView } from './place-locator.js'
import type { WeatherPlacesStore } from './places-store.js'

const HOUR_MS = 60 * 60 * 1_000

export interface WeatherForecastProviderDeps {
  readonly places: WeatherPlacesStore
  readonly forecasts: ForecastCache
  readonly search: PlaceSearch
  readonly forget: ForgetPlaces
  readonly locator: PlaceLocator
  /** What a service reader knows of a place of one person is no longer so; the place is not named. */
  readonly personalPlaceChanged: () => void
  readonly now: () => number
}

/** What is still ahead at `nowMs`: a kept forecast must not open with hours and days gone by. */
export function forecastFrom(
  forecast: WeatherForecastData,
  view: {
    readonly nowMs: number
    readonly timeZone: string
    readonly days: number
    readonly hours: number
    readonly from?: string
    readonly to?: string
  },
): WeatherForecastData {
  const today = localDateOf(view.nowMs, view.timeZone)
  // ISO dates compare as text.
  const first = view.from !== undefined && view.from > today ? view.from : today
  const { to } = view
  return {
    current: forecast.current,
    hourly:
      forecast.hourly?.filter((h) => h.startMs + HOUR_MS > view.nowMs).slice(0, view.hours) ?? null,
    daily:
      forecast.daily
        ?.filter((d) => d.date >= first && (to === undefined || d.date <= to))
        .slice(0, view.days) ?? null,
    alerts: forecast.alerts?.filter((a) => a.endMs === null || a.endMs > view.nowMs) ?? null,
  }
}

function unavailable(
  reason: 'place-not-found' | 'home-position-unread' | 'no-forecast-yet',
  refreshFailure: WeatherRefreshFailure | null = null,
): WeatherForecastAnswer {
  return { state: 'unavailable', reason, refreshFailure }
}

function notLocated(reason: PlaceRefusal): WeatherForecastAnswer {
  if (reason === 'home-not-set' || reason === 'place-removed') return { state: reason }
  return unavailable(reason)
}

export function createWeatherForecastProvider(
  deps: WeatherForecastProviderDeps,
): IWeatherForecastProvider {
  return {
    getForecast: async ({ caller, placeId, ...view }): Promise<WeatherForecastAnswer> => {
      const located = await deps.locator.locate(caller.userId, placeId)
      if (!located.ok) return notLocated(located.reason)
      const read = await deps.forecasts.read(located.position, located.reader)
      const nowMs = deps.now()
      const { row, failure, waitsUntilMs } = forecastForPlace(read, located.sinceMs, nowMs)
      if (row === null) return unavailable('no-forecast-yet', failure)
      const ageMs = Math.max(0, nowMs - row.fetchedAtMs)
      return {
        state: 'ready',
        place: located.place,
        source: { id: row.sourceId, name: row.sourceName, credit: row.credit },
        fetchedAtMs: row.fetchedAtMs,
        ageMs,
        refreshFailure: failure,
        waitsForTurnUntilMs: waitsUntilMs,
        expired: ageMs >= WEATHER_BELIEVED_MS,
        forecast: forecastFrom(row.forecast, {
          nowMs,
          timeZone: located.position.timeZone,
          ...view,
        }),
        nextPrecipitation: nextPrecipitationOf(row.forecast.hourly, nowMs),
      }
    },

    listPlaces: async ({ caller }) => {
      const [status, house, own] = await Promise.all([
        deps.locator.siteStatus(),
        deps.places.list('house'),
        deps.places.list(caller),
      ])
      return [
        homeView(status),
        ...house.map((place) => savedPlaceView(place, 'house')),
        ...own.map((place) => savedPlaceView(place, 'mine')),
      ]
    },

    searchPlaces: async ({ caller, ...input }) => deps.search.search(caller.userId, input),

    addPlace: async ({ caller, ...input }) => {
      const added = await deps.places.add(caller, input)
      return added.ok ? { ok: true, place: savedPlaceView(added.place, 'mine') } : added
    },

    renamePlace: async ({ caller, placeId, name }) => {
      const renamed = await deps.places.rename(caller, placeId, name)
      return renamed.ok ? { ok: true, place: savedPlaceView(renamed.place, 'mine') } : renamed
    },

    removePlace: async ({ caller, placeId }) => {
      const gone = await deps.places.remove(caller, placeId)
      if (gone === null) return { ok: false, reason: 'not-found' }
      await deps.forget([gone])
      deps.personalPlaceChanged()
      return { ok: true }
    },
  }
}
