/** `weather-forecast-admin`: the sources of the hub, the one in use, and the places of the house. */
import type { IScopedLogger, IWeatherForecastAdminProvider } from '@dominevo/types'
import type { ForecastCache } from './forecast-cache.js'
import type { WeatherPlacesStore } from './places-store.js'
import type { SourceDirectory } from './source-directory.js'
import { savedPlaceView } from './weather-forecast-provider.js'

export function createWeatherForecastAdminProvider(deps: {
  readonly directory: SourceDirectory
  readonly forecasts: ForecastCache
  readonly places: WeatherPlacesStore
  readonly logger: IScopedLogger
}): IWeatherForecastAdminProvider {
  const { directory, forecasts, places, logger } = deps
  return {
    listSources: async () => {
      const [selectedSourceId, listing] = await Promise.all([
        directory.selectedId(),
        directory.list(),
      ])
      return {
        selectedSourceId,
        defaultSourceId: directory.defaultSourceId,
        sources: listing.sources.map((source) => ({
          ...source.info,
          id: source.id,
          providerAddonId: source.addonId,
          selected: source.id === selectedSourceId,
          ...forecasts.health(source.id),
          refreshIntervalMs: forecasts.intervalOf(source.id, source.info.requestsPerDay),
        })),
        unanswered: [...listing.unanswered],
      }
    },

    setSource: async ({ sourceId }) => {
      const wanted = sourceId ?? directory.defaultSourceId
      const lookup = await directory.find(wanted)
      if (lookup.state === 'missing') return { ok: false, reason: 'source-not-found' }
      if (lookup.state === 'unanswered' || lookup.source.info.blocked !== null) {
        return { ok: false, reason: 'source-not-usable' }
      }
      await directory.select(sourceId)
      forecasts.forgetPause(wanted)
      logger.info('weather forecast: source chosen', { meta: { sourceId: wanted } })
      return { ok: true, selectedSourceId: wanted }
    },

    addHousePlace: async (input) => {
      const added = await places.add('house', input)
      return added.ok ? { ok: true, place: savedPlaceView(added.place, 'house') } : added
    },

    renameHousePlace: async ({ placeId, name }) => {
      const renamed = await places.rename('house', placeId, name)
      return renamed.ok ? { ok: true, place: savedPlaceView(renamed.place, 'house') } : renamed
    },

    removeHousePlace: async ({ placeId }) =>
      (await places.remove('house', placeId)) ? { ok: true } : { ok: false, reason: 'not-found' },
  }
}
