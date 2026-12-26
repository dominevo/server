/**
 * The hub's weather forecast (planning#1660, D1285, `docs/architecture/weather-forecast.md`): holds
 * the chosen source, asks it, keeps its answers and serves people. It also provides the built-in
 * source, so a hub has a forecast without a key and without an integration.
 */
import { randomUUID } from 'node:crypto'
import {
  BaseAddon,
  type IWeatherForecastSourceProvider,
  type ProviderRegistration,
  weatherForecastAdminCapability,
  weatherForecastCapability,
  weatherForecastSourceCapability,
} from '@dominevo/types'
import { ForecastCache } from './forecast-cache.js'
import { createForgetPlaces } from './forget-places.js'
import { createOpenMeteoSource, OPEN_METEO_SOURCE_ID } from './open-meteo.js'
import { PlaceSearch } from './place-search.js'
import { WeatherPlacesStore } from './places-store.js'
import { weatherRecordKinds } from './record-kinds.js'
import { SourceDirectory, stampSourceId } from './source-directory.js'
import { createWeatherForecastAdminProvider } from './weather-forecast-admin-provider.js'
import { createWeatherForecastProvider } from './weather-forecast-provider.js'

const ADDON_ID = 'weather-forecast'

export class WeatherForecastAddon extends BaseAddon {
  readonly id: string = ADDON_ID

  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const { records, logger } = this.ctx
    if (records === undefined) throw new Error('weather-forecast needs ctx.records on the hub')
    await records.declare(weatherRecordKinds)
    const now = (): number => Date.now()
    const directory = new SourceDirectory({
      holders: () =>
        (
          this.capabilities?.getCollectionEntries<IWeatherForecastSourceProvider>(
            'weather-forecast-source',
          ) ?? []
        ).map(([addonId, provider]) => ({ addonId, provider })),
      choice: records.kind(weatherRecordKinds.choice),
      defaultSourceId: stampSourceId(ADDON_ID, OPEN_METEO_SOURCE_ID),
    })
    const places = new WeatherPlacesStore(
      {
        people: records.kind(weatherRecordKinds['person-places']),
        house: records.kind(weatherRecordKinds['house-places']),
      },
      () => randomUUID(),
    )
    const forecasts = new ForecastCache({
      directory,
      rows: records.kind(weatherRecordKinds.forecasts),
      logger,
      now,
      housePositions: async () => (await places.list('house')).length + 1,
    })
    const siteLocation = () => this.ctx.api.system.getSiteLocation.query()
    const forget = createForgetPlaces({ places, forecasts, siteLocation, logger })
    logger.info('Initialized — weather forecast')
    return [
      {
        capability: weatherForecastSourceCapability,
        provider: createOpenMeteoSource({ fetchFn: fetch, logger, now }),
      },
      {
        capability: weatherForecastCapability,
        provider: createWeatherForecastProvider({
          places,
          forecasts,
          search: new PlaceSearch({ directory, logger, now }),
          forget,
          siteLocation,
          logger,
          now,
        }),
      },
      {
        capability: weatherForecastAdminCapability,
        provider: createWeatherForecastAdminProvider({
          directory,
          forecasts,
          places,
          forget,
          logger,
        }),
      },
    ]
  }
}

export default WeatherForecastAddon
