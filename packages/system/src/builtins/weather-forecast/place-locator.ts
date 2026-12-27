/** Where a place is, for whoever may see it: the home, a place of the house, or one of a person. */
import {
  type IScopedLogger,
  type SiteLocationStatus,
  WEATHER_HOME_PLACE_ID,
  type WeatherPlace,
  type WeatherPosition,
} from '@dominevo/types'
import type { WeatherPlacesStore } from './places-store.js'
import type { StoredWeatherPlace } from './record-kinds.js'
import type { PlaceReader } from './request-share.js'

export type PlaceRefusal =
  | 'home-not-set'
  | 'home-position-unread'
  | 'place-removed'
  | 'place-not-found'

export type LocatedPlace =
  | {
      readonly ok: true
      readonly place: WeatherPlace
      readonly position: WeatherPosition
      readonly reader: PlaceReader
      /** Since when this place is on the hub; `null` for the home, or when nobody kept it. */
      readonly sinceMs: number | null
    }
  | { readonly ok: false; readonly reason: PlaceRefusal }

export interface PlaceLocator {
  /** `null`: the position of the home could not be read this time. */
  readonly siteStatus: () => Promise<SiteLocationStatus | null>
  /** `userId` null: the house asks, so only its own places are there. */
  readonly locate: (userId: string | null, placeId: string) => Promise<LocatedPlace>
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
export function homeView(status: SiteLocationStatus | null): WeatherPlace {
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

export function createPlaceLocator(deps: {
  readonly places: WeatherPlacesStore
  readonly siteLocation: () => Promise<SiteLocationStatus>
  readonly logger: IScopedLogger
}): PlaceLocator {
  const siteStatus = async (): Promise<SiteLocationStatus | null> => {
    try {
      return await deps.siteLocation()
    } catch {
      deps.logger.warn('weather forecast: the position of the home could not be read')
      return null
    }
  }

  const locateHome = async (): Promise<LocatedPlace> => {
    const status = await siteStatus()
    if (status === null) return { ok: false, reason: 'home-position-unread' }
    if (status.location === null) return { ok: false, reason: 'home-not-set' }
    const { latitude, longitude } = status.location
    return {
      ok: true,
      place: homeView(status),
      position: { latitude, longitude, timeZone: status.timeZone },
      reader: 'home',
      sinceMs: null,
    }
  }

  return {
    siteStatus,
    locate: async (userId, placeId) => {
      if (placeId === WEATHER_HOME_PLACE_ID) return locateHome()
      const found = await deps.places.find(userId, placeId)
      if (found.state === 'removed') return { ok: false, reason: 'place-removed' }
      if (found.state === 'unknown') return { ok: false, reason: 'place-not-found' }
      const { place, owner } = found
      // The store finds a personal place only for the person who asked.
      const reader: PlaceReader = owner === 'mine' && userId !== null ? { userId } : 'house'
      return {
        ok: true,
        place: savedPlaceView(place, owner),
        position: place,
        reader,
        sinceMs: place.addedAtMs ?? null,
      }
    },
  }
}
