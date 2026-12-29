/** The last 24 hours of one reading of a device, from the history the hub keeps. */
import {
  type DeviceHistoryQueryResult,
  type DeviceHistorySeriesInfo,
  pickPrimarySeriesKey,
} from '@dominevo/types'
import {
  alignSeries,
  anchorNow,
  linePoints,
  parseCapKey,
  useTrpcClient,
} from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useAuth } from '../../contexts/auth-context'
import { callFailureOf } from '../data/call-failure'
import { DAY_MS, readSeries, SERIES_FRESH_MS, useSeriesList } from '../data/use-series'
import { useSeenNow } from './use-seen-now'

/** A day moves slowly: its line is read again this often. */
export const DAY_AGAIN_MS = 5 * 60_000

export interface DayPoint {
  readonly x: number
  readonly v: number | null
}

export interface DayRange {
  readonly low: number
  readonly high: number
}

export interface Day {
  /** A null between two of them is a time nobody measured: the line stops there. */
  readonly points: readonly DayPoint[]
  readonly unit: string | null
  readonly info: Pick<DeviceHistorySeriesInfo, 'key' | 'displayName'>
  /** Of what was recorded in the day; null when nothing was. */
  readonly range: DayRange | null
  /** What it reads now; null when the last value is too old to say so. */
  readonly last: number | null
}

/** An unanswered read is `pending`, never `none`. */
export type DaySeries =
  | { readonly status: 'pending' | 'none' | 'denied' }
  | { readonly status: 'failed'; readonly retry: () => void }
  | ({ readonly status: 'ok' } & Day)

const isNumber = (value: number | null | undefined): value is number => typeof value === 'number'

export function dayOf(
  info: DeviceHistorySeriesInfo,
  result: DeviceHistoryQueryResult,
  from: number,
  until: number,
): Day {
  const { points, gapMs, held } = linePoints(info, result, from, until)
  const { xs, ys } = alignSeries([{ points, ...(gapMs !== undefined && { gapMs }) }])
  const recorded = result.series.some(
    ({ scope, points: own }) => scope === info.scope && own.length > 0,
  )
  // The value the day opened with was in force, so it counts beside what was recorded in it.
  const values = recorded ? points.flatMap(({ v, min, max }) => [min ?? v, max ?? v]) : []
  const known = values.filter(isNumber)
  const end = points.at(-1)
  const isFresh = held || (end !== undefined && until - end.t <= (gapMs ?? 0))
  return {
    points: xs.map((x, at) => ({ x, v: ys[0]?.[at] ?? null })),
    unit: info.unit,
    info,
    range: known.length > 0 ? { low: Math.min(...known), high: Math.max(...known) } : null,
    last: isFresh ? (end?.v ?? null) : null,
  }
}

/**
 * The reading asked for; else the one the device shows, else the one its card would trend, else the
 * first number it keeps.
 */
export function chosenSeries(
  list: readonly DeviceHistorySeriesInfo[],
  key: string | undefined,
  shownKey: string | null,
): DeviceHistorySeriesInfo | undefined {
  const own = list.filter((series) => series.scope === '')
  if (key !== undefined) return own.find((series) => series.key === key)
  const gauges = own.filter((series) => series.kind === 'gauge')
  const byKey = (wanted: string | null) => gauges.find((series) => series.key === wanted)
  const primary = pickPrimarySeriesKey({
    enabledCaps: [...new Set(gauges.flatMap((one) => parseCapKey(one.key)?.cap ?? []))],
    hasData: (one) => byKey(one) !== undefined,
  })
  return byKey(shownKey) ?? byKey(primary) ?? gauges[0]
}

/** `shownKey`: the reading whose value stands beside the line, when it is known. */
export function useDaySeries(
  deviceId: number,
  key: string | undefined,
  shownKey: string | null,
): DaySeries {
  const client = useTrpcClient()
  const callerId = useAuth().user?.id ?? ''
  const list = useSeriesList(callerId, deviceId)
  const info = list.data ? chosenSeries(list.data, key, shownKey) : undefined
  const now = useSeenNow(DAY_AGAIN_MS)
  const to = anchorNow(now, DAY_MS)
  const window = useMemo(() => ({ from: to - DAY_MS, to }), [to])
  const read = useQuery({
    queryKey: ['dashboards', callerId, 'day', deviceId, info?.key, to],
    enabled: info !== undefined,
    staleTime: SERIES_FRESH_MS,
    // The line stays while the next minute is read, never under the name of another reading.
    placeholderData: (before, query) =>
      query?.queryKey[3] === deviceId && query.queryKey[4] === info?.key ? before : undefined,
    queryFn: () => {
      if (!info) throw new Error('no reading was chosen')
      return readSeries(client, { deviceId, key: info.key, window })
    },
  })
  const { data } = read
  const { refetch: listAgain } = list
  const { refetch: readAgain } = read
  return useMemo<DaySeries>(() => {
    const failed = list.isError ? list.error : read.isError ? read.error : null
    if (failed !== null) {
      if (callFailureOf(failed).code === 'no-access') return { status: 'denied' }
      return { status: 'failed', retry: () => void (list.isError ? listAgain() : readAgain()) }
    }
    if (list.data && !info) return { status: 'none' }
    if (!info || !data) return { status: 'pending' }
    return { status: 'ok', ...dayOf(info, data, window.from, Math.min(window.to, now)) }
  }, [
    list.isError,
    list.error,
    list.data,
    read.isError,
    read.error,
    info,
    data,
    window,
    now,
    listAgain,
    readAgain,
  ])
}
