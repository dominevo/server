/**
 * `weather-forecast`, for a person. The router decides WHO may call (the `weather.view` feature) and
 * stamps the caller; everything here is keyed by that stamp, never by an input.
 */
import {
  type IScopedLogger,
  type IWeatherForecastProvider,
  localDateOf,
  type SiteLocationStatus,
  WEATHER_BELIEVED_MS,
  WEATHER_HOME_PLACE_ID,
  type WeatherForecastAnswer,
  type WeatherForecastData,
  type WeatherPlace,
  type WeatherPosition,
  type WeatherRefreshFailure,
} from '@dominevo/types'
import type { ForecastCache } from './forecast-cache.js'
import type { ForgetPlaces } from './forget-places.js'
import { nextPrecipitationOf } from './next-precipitation.js'
import type { PlaceSearch } from './place-search.js'
import type { WeatherPlacesStore } from './places-store.js'
import type { StoredWeatherPlace } from './record-kinds.js'
import type { PlaceReader } from './request-share.js'

const HOUR_MS = 60 * 60 * 1_000

export interface WeatherForecastProviderDeps {
  readonly places: WeatherPlacesStore
  readonly forecasts: ForecastCache
  readonly search: PlaceSearch
  readonly forget: ForgetPlaces
  readonly siteLocation: () => Promise<SiteLocationStatus>
  readonly logger: IScopedLogger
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

export function savedPlaceView(
  place: StoredWeatherPlace,
  owner: WeatherPlace['owner'],
): WeatherPlace {
  return {
    id: place.id,
    kind: 'saved',
    owner,
    name: place.name,
    region: place.region,
    country: place.country,
    timeZone: place.timeZone,
    hasPosition: true,
  }
}

/** `null`: its position could not be read, which is not the same as one nobody set. */
function homeView(status: SiteLocationStatus | null): WeatherPlace {
  return {
    id: WEATHER_HOME_PLACE_ID,
    kind: 'home',
    owner: 'house',
    name: null,
    region: null,
    country: null,
    timeZone: status?.timeZone ?? null,
    hasPosition: status === null ? null : status.location !== null,
  }
}

type Located =
  | {
      readonly ok: true
      readonly place: WeatherPlace
      readonly position: WeatherPosition
      readonly reader: PlaceReader
    }
  | { readonly ok: false; readonly answer: WeatherForecastAnswer }

function unavailable(
  reason: 'place-not-found' | 'home-position-unread' | 'no-forecast-yet',
  refreshFailure: WeatherRefreshFailure | null = null,
): WeatherForecastAnswer {
  return { state: 'unavailable', reason, refreshFailure }
}

export function createWeatherForecastProvider(
  deps: WeatherForecastProviderDeps,
): IWeatherForecastProvider {
  const siteStatus = async (): Promise<SiteLocationStatus | null> => {
    try {
      return await deps.siteLocation()
    } catch {
      deps.logger.warn('weather forecast: the position of the home could not be read')
      return null
    }
  }

  const locateHome = async (): Promise<Located> => {
    const status = await siteStatus()
    if (status === null) return { ok: false, answer: unavailable('home-position-unread') }
    if (status.location === null) return { ok: false, answer: { state: 'home-not-set' } }
    const { latitude, longitude } = status.location
    return {
      ok: true,
      place: homeView(status),
      position: { latitude, longitude, timeZone: status.timeZone },
      reader: 'home',
    }
  }

  const locate = async (userId: string, placeId: string): Promise<Located> => {
    if (placeId === WEATHER_HOME_PLACE_ID) return locateHome()
    const found = await deps.places.find(userId, placeId)
    if (found.state === 'removed') return { ok: false, answer: { state: 'place-removed' } }
    if (found.state === 'unknown') return { ok: false, answer: unavailable('place-not-found') }
    const { place, owner } = found
    return {
      ok: true,
      place: savedPlaceView(place, owner),
      position: place,
      reader: owner === 'house' ? 'house' : { userId },
    }
  }

  return {
    getForecast: async ({ caller, placeId, ...view }): Promise<WeatherForecastAnswer> => {
      const located = await locate(caller.userId, placeId)
      if (!located.ok) return located.answer
      const { row, failure, waitsUntilMs } = await deps.forecasts.read(
        located.position,
        located.reader,
      )
      if (row === null) return unavailable('no-forecast-yet', failure)
      const nowMs = deps.now()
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
        siteStatus(),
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
      return { ok: true }
    },
  }
}
