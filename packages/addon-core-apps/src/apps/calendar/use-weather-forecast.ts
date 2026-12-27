/** use-weather-forecast — the forecast reads. They go only once the hub said this person has the weather. */
import { useCapQuery } from '@dominevo/viewer-kit'
import { useIsFocused } from '@react-navigation/native'
import { useCallback, useMemo } from 'react'
import type { DayRange } from './calendar-nav.js'
import type { HubRead } from './use-calendar-data.js'
import { HOME_PLACE_ID } from './weather-access.js'
import { useWeather } from './weather-context.js'
import type { ForecastAge } from './weather-messages.js'
import { answerAt, dayByDate, monthAsk, staleOf } from './weather-model.js'
import type { WeatherCredit, WeatherDay, WeatherForecastAnswer } from './weather-types.js'

/** The hub keeps the forecast and refreshes it when it is due, so asking it again costs the source nothing. */
const FORECAST_STALE_MS = 60_000
/** How often a page of the weather asks the hub again while it is the one in view. */
export const PAGE_REFRESH_MS = 10 * 60_000
/** The same for a calendar: the hub reads the home at most every half hour, so sooner would bring the same icons. */
const CALENDAR_REFRESH_MS = 30 * 60_000

/** When each answer was received, for the renders in which the query shows it in place of one still on its way. */
const receivedAt = new WeakMap<WeatherForecastAnswer, number>()

/** When the phone received the answer the query shows. The host's query says it, though the kit's typings do not. */
function receivedMs(query: object, answer: WeatherForecastAnswer): number {
  const told =
    'dataUpdatedAt' in query && typeof query.dataUpdatedAt === 'number' ? query.dataUpdatedAt : 0
  const at = told > 0 ? told : (receivedAt.get(answer) ?? Date.now())
  receivedAt.set(answer, at)
  return at
}

export interface ForecastAsk {
  readonly placeId: string
  readonly from?: string
  readonly to?: string
  readonly days?: number
  readonly hours: number
}

interface ForecastOptions {
  readonly keepPrevious?: boolean
  /** Asked again this often, while its page is the one in view and the app is in front. */
  readonly refreshMs: number
}

const NOTHING_ASKED: ForecastAsk = { placeId: HOME_PLACE_ID, hours: 0 }

/**
 * The forecast as it stands at `nowMs`: a screen that ticks passes its clock, so an answer nobody could renew still grows
 * old. Nothing is read while `ask` is `null`.
 */
export function useWeatherForecast(
  ask: ForecastAsk | null,
  nowMs: number,
  { keepPrevious = false, refreshMs }: ForecastOptions,
): HubRead<WeatherForecastAnswer> {
  const { readable } = useWeather()
  // Under a page pushed over it a screen stays mounted. A section that is not shown is not, and in the background the host asks nothing.
  const inView = useIsFocused()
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
      ...(inView ? { refetchIntervalMs: refreshMs } : {}),
    },
  )
  const { refetch } = query
  const answer = enabled ? (query.data ?? undefined) : undefined
  const received = answer === undefined ? 0 : receivedMs(query, answer)
  return {
    data: useMemo(
      () => (answer === undefined ? undefined : answerAt(answer, received, nowMs)),
      [answer, received, nowMs],
    ),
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
  /** Of when an old forecast is; `null` while nothing is wrong with it. */
  readonly old: ForecastAge | null
}

/** One read for all the days of a view; a `null` range for a view that draws no weather. */
export function useCalendarWeather(
  range: DayRange | null,
  todayMs: number,
  nowMs: number,
): CalendarWeather {
  const first = range?.firstDayMs
  const end = range?.endDayMs
  const ask = useMemo<ForecastAsk | null>(() => {
    const span =
      first === undefined || end === undefined
        ? null
        : monthAsk({ firstDayMs: first, endDayMs: end, todayMs })
    return span === null ? null : { placeId: HOME_PLACE_ID, ...span, hours: 0 }
  }, [first, end, todayMs])
  const { data } = useWeatherForecast(ask, nowMs, {
    keepPrevious: true,
    refreshMs: CALENDAR_REFRESH_MS,
  })
  return useMemo(() => {
    const days = dayByDate(data)
    if (days.size === 0 || data?.state !== 'ready') return { days, credit: null, old: null }
    return { days, credit: data.source.credit, old: staleOf(data) === null ? null : data }
  }, [data])
}
