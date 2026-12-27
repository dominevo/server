/** use-weather-forecast — the forecast reads. They go only once the hub said this person has the weather. */
import { useCapQuery } from '@dominevo/viewer-kit'
import { useCallback, useMemo } from 'react'
import type { DayRange } from './calendar-nav.js'
import type { HubRead } from './use-calendar-data.js'
import { HOME_PLACE_ID } from './weather-access.js'
import { useWeather } from './weather-context.js'
import { dayByDate, monthAsk } from './weather-model.js'
import type { WeatherCredit, WeatherDay, WeatherForecastAnswer } from './weather-types.js'

/** The hub keeps the forecast and refreshes it when it is due, so asking it again costs the source nothing. */
const FORECAST_STALE_MS = 60_000
const PAGE_REFRESH_MS = 10 * 60_000

export interface ForecastAsk {
  readonly placeId: string
  readonly from?: string
  readonly to?: string
  readonly days?: number
  readonly hours: number
}

interface ForecastOptions {
  readonly keepPrevious?: boolean
  readonly refresh?: boolean
}

const NOTHING_ASKED: ForecastAsk = { placeId: HOME_PLACE_ID, hours: 0 }

/** Nothing is read while `ask` is `null`. */
export function useWeatherForecast(
  ask: ForecastAsk | null,
  { keepPrevious = false, refresh = false }: ForecastOptions = {},
): HubRead<WeatherForecastAnswer> {
  const { readable } = useWeather()
  const enabled = readable && ask !== null
  const query = useCapQuery<WeatherForecastAnswer | null>(
    'weatherForecast',
    'getForecast',
    ask ?? NOTHING_ASKED,
    {
      enabled,
      retry: false,
      keepPrevious,
      staleTimeMs: FORECAST_STALE_MS,
      ...(refresh ? { refetchIntervalMs: PAGE_REFRESH_MS } : {}),
    },
  )
  const { refetch } = query
  return {
    data: enabled ? (query.data ?? undefined) : undefined,
    isError: enabled && query.isError,
    paused: query.isPending && !query.isFetching,
    refetch: useCallback(() => void refetch(), [refetch]),
  }
}

/** The weather a view of the calendar draws beside its days: the home's. */
export interface CalendarWeather {
  readonly days: ReadonlyMap<string, WeatherDay>
  /** `null` while no day of the view has a forecast: then nothing is drawn and nobody is to be credited. */
  readonly credit: WeatherCredit | null
}

/** One read for all the days of a view; `null` for a view that draws no weather. */
export function useCalendarWeather(range: DayRange | null, todayMs: number): CalendarWeather {
  const first = range?.firstDayMs
  const end = range?.endDayMs
  const ask = useMemo<ForecastAsk | null>(() => {
    const span =
      first === undefined || end === undefined
        ? null
        : monthAsk({ firstDayMs: first, endDayMs: end, todayMs })
    return span === null ? null : { placeId: HOME_PLACE_ID, ...span, hours: 0 }
  }, [first, end, todayMs])
  const { data } = useWeatherForecast(ask, { keepPrevious: true })
  return useMemo(() => {
    const days = dayByDate(data)
    return { days, credit: days.size > 0 && data?.state === 'ready' ? data.source.credit : null }
  }, [data])
}
