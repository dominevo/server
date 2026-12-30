/** The forecast of a place and the places a person may choose, for who may read them. */
import { WEATHER_BELIEVED_MS, type WeatherForecastAnswer, type WeatherPlace } from '@dominevo/types'
import { useDashboardHost } from './host'
import { isNotOnThisHub } from './read-errors'
import { useWidgetRead, type WidgetRead } from './widget-read'

const FORECAST_READ_MS = 10 * 60_000
/** Without a forecast the hub may have one soon. */
const NO_FORECAST_READ_MS = 60_000
const PLACES_READ_MS = 5 * 60_000
/** Enough for the widest widget, and for the hours that pass before the next read. */
const HOURS = 24

export type ReadyForecast = Extract<WeatherForecastAnswer, { readonly state: 'ready' }>

export type Forecast =
  | Exclude<WeatherForecastAnswer, { readonly state: 'ready' }>
  /** `readAtMs` is on the clock of the screen: the forecast grows older while the hub is away. */
  | (ReadyForecast & { readonly readAtMs: number })
  /** The hub is older than this widget. */
  | { readonly state: 'needs-update' }

export function useForecast(placeId: string): WidgetRead<Forecast> {
  const client = useDashboardHost().useHub()
  return useWidgetRead<Forecast>({
    key: ['weather', placeId],
    everyMs: (last) => (last?.state === 'ready' ? FORECAST_READ_MS : NO_FORECAST_READ_MS),
    read: async () => {
      try {
        const answer = await client.weatherForecast.getForecast.query({
          placeId,
          days: 0,
          hours: HOURS,
        })
        return answer.state === 'ready' ? { ...answer, readAtMs: Date.now() } : answer
      } catch (error) {
        if (isNotOnThisHub(error)) return { state: 'needs-update' }
        throw error
      }
    },
  })
}

/** How old it is by now. */
export const ageOf = (
  { ageMs, readAtMs }: Pick<ReadyForecast, 'ageMs'> & { readonly readAtMs: number },
  now: number,
): number => ageMs + Math.max(0, now - readAtMs)

export const isTooOld = (ageMs: number): boolean => ageMs >= WEATHER_BELIEVED_MS

/** The home, the places of the house and the person's own: never those of somebody else. */
export function useWeatherPlaces(): WidgetRead<readonly WeatherPlace[]> {
  const client = useDashboardHost().useHub()
  return useWidgetRead({
    key: ['weather-places'],
    everyMs: PLACES_READ_MS,
    read: () => client.weatherForecast.listPlaces.query({}),
  })
}
