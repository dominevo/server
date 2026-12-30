/** The states a device was in for the last 24 hours, from the history the hub keeps. */
import { anchorNow, stateRow, useTrpcClient } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../../../contexts/auth-context'
import { DAY_MS, readSeries, SERIES_FRESH_MS } from '../../../data/use-series'
import type { DrawnSeries } from '../../../model/history-series'
import { DAY_AGAIN_MS } from '../../use-day-series'
import { useSeenNow } from '../../use-seen-now'

export type DayStates =
  | { readonly status: 'pending' }
  | { readonly status: 'failed'; readonly retry: () => void }
  | {
      readonly status: 'ok'
      readonly range: { readonly from: number; readonly to: number }
      readonly row: ReturnType<typeof stateRow>
    }

export function useDayStates(deviceId: number, series: DrawnSeries): DayStates {
  const client = useTrpcClient()
  const callerId = useAuth().user?.id ?? ''
  const now = useSeenNow(DAY_AGAIN_MS)
  const to = anchorNow(now, DAY_MS)
  const range = { from: to - DAY_MS, to }
  const read = useQuery({
    // The day of a series, whoever draws it.
    queryKey: ['dashboards', callerId, 'day', deviceId, series.key, to],
    staleTime: SERIES_FRESH_MS,
    placeholderData: (before, query) =>
      query?.queryKey[3] === deviceId && query.queryKey[4] === series.key ? before : undefined,
    queryFn: () => readSeries(client, { deviceId, key: series.key, window: range }),
  })
  if (read.isError) return { status: 'failed', retry: () => void read.refetch() }
  if (!read.data) return { status: 'pending' }
  return {
    status: 'ok',
    range,
    row: stateRow(series, read.data, range.from, Math.min(range.to, now)),
  }
}
