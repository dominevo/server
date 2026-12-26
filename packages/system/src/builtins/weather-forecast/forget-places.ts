/** After a place is gone: its kept forecast goes too, unless another place is at the same spot. */
import type { IScopedLogger, SiteLocationStatus } from '@dominevo/types'
import { type ForecastCache, spotOf } from './forecast-cache.js'
import type { WeatherPlacesStore } from './places-store.js'
import type { StoredWeatherPlace } from './record-kinds.js'

export type ForgetPlaces = (gone: readonly StoredWeatherPlace[]) => Promise<void>

/** Never throws: the place is already removed, and a kept forecast ages out by itself. */
export function createForgetPlaces(deps: {
  readonly places: WeatherPlacesStore
  readonly forecasts: ForecastCache
  readonly siteLocation: () => Promise<SiteLocationStatus>
  readonly logger: IScopedLogger
}): ForgetPlaces {
  return async (gone) => {
    if (gone.length === 0) return
    try {
      const [places, site] = await Promise.all([deps.places.all(), deps.siteLocation()])
      const home =
        site.location === null
          ? []
          : [
              {
                latitude: site.location.latitude,
                longitude: site.location.longitude,
                timeZone: site.timeZone,
              },
            ]
      const used = new Set([...places, ...home].map(spotOf))
      for (const place of gone) {
        if (!used.has(spotOf(place))) await deps.forecasts.forget(place)
      }
    } catch {
      deps.logger.warn('weather forecast: the forecast of a removed place was not deleted', {
        meta: { places: gone.length },
      })
    }
  }
}
