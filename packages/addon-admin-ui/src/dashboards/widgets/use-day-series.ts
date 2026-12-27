/** The last 24 hours of one reading of a device, from the history the hub keeps. */
import type { DeviceHistorySeriesInfo } from '@dominevo/types'
import { anchorNow, linePoints, useTrpcClient } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useAuth } from '../../contexts/auth-context'
import { callFailureOf } from '../data/call-failure'
import { DAY_MS, readSeries, SERIES_FRESH_MS, useSeriesList } from '../data/use-series'

export interface DayPoint {
  readonly x: number
  readonly v: number | null
}

/** An unanswered read is `pending`, never `none`. */
export type DaySeries =
  | { readonly status: 'pending' | 'none' | 'failed' | 'denied' }
  | { readonly status: 'ok'; readonly points: readonly DayPoint[]; readonly unit: string | null }

/** The reading asked for, else the first number the device keeps. */
function chosen(
  list: readonly DeviceHistorySeriesInfo[],
  key: string | undefined,
): DeviceHistorySeriesInfo | undefined {
  const own = list.filter((series) => series.scope === '')
  return key === undefined
    ? own.find((series) => series.kind === 'gauge')
    : own.find((series) => series.key === key)
}

export function useDaySeries(deviceId: number, key: string | undefined): DaySeries {
  const client = useTrpcClient()
  const callerId = useAuth().user?.id ?? ''
  const list = useSeriesList(callerId, deviceId)
  const info = list.data ? chosen(list.data, key) : undefined
  const to = anchorNow(Date.now(), DAY_MS)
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
  return useMemo<DaySeries>(() => {
    const failed = list.isError ? list.error : read.isError ? read.error : null
    if (failed !== null) {
      return { status: callFailureOf(failed).code === 'no-access' ? 'denied' : 'failed' }
    }
    if (list.data && !info) return { status: 'none' }
    if (!info || !data) return { status: 'pending' }
    const { points } = linePoints(info, data, window.from, Math.min(window.to, Date.now()))
    return { status: 'ok', unit: info.unit, points: points.map(({ t, v }) => ({ x: t, v })) }
  }, [list.isError, list.error, list.data, read.isError, read.error, info, data, window])
}
