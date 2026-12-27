/** `weather-forecast-admin`: the sources of the hub, the one in use, and the places of the house. */
import type { IScopedLogger, IWeatherForecastAdminProvider } from '@dominevo/types'
import type { ForecastCache } from './forecast-cache.js'
import type { ForgetPlaces } from './forget-places.js'
import { savedPlaceView } from './place-locator.js'
import type { WeatherPlacesStore } from './places-store.js'
import type { SourceDirectory } from './source-directory.js'

export function createWeatherForecastAdminProvider(deps: {
  readonly directory: SourceDirectory
  readonly forecasts: ForecastCache
  readonly places: WeatherPlacesStore
  readonly forget: ForgetPlaces
  readonly logger: IScopedLogger
  /** What the service readers know of a place, or (`null`) of every place, is no longer so. */
  readonly changed: (placeId: string | null) => void
}): IWeatherForecastAdminProvider {
  const { directory, forecasts, places, forget, logger, changed } = deps
  return {
    listSources: async () => {
      const [selectedSourceId, listing] = await Promise.all([
        directory.selectedId(),
        directory.list(),
      ])
      const sources = await Promise.all(
        listing.sources.map(async (source) => {
          const every = await forecasts.intervalsOf(source.id, source.info.requestsPerDay)
          return {
            ...source.info,
            id: source.id,
            providerAddonId: source.addonId,
            selected: source.id === selectedSourceId,
            ...forecasts.health(source.id),
            refreshIntervalMs: every.house,
            personalRefreshIntervalMs: every.people,
          }
        }),
      )
      return {
        selectedSourceId,
        defaultSourceId: directory.defaultSourceId,
        sources,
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
      forecasts.sourceChosen(wanted)
      changed(null)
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

    removeHousePlace: async ({ placeId }) => {
      const gone = await places.remove('house', placeId)
      if (gone === null) return { ok: false, reason: 'not-found' }
      await forget([gone])
      changed(gone.id)
      return { ok: true }
    },

    removeUser: async ({ userId }) => {
      const gone = await places.removePerson(userId)
      await forget(gone)
      return { removed: gone.length }
    },
  }
}
