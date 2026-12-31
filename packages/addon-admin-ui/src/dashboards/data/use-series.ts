/**
 * The history the hub keeps of one device, read the way it allows a person to: one device and one
 * series at a time. The hub answers whoever may view the device. The reads of the library ask for
 * several at once, and first whether the history is installed: both are for administrators.
 */
import type { DeviceHistoryQueryResult, DeviceHistorySeriesInfo } from '@dominevo/types'
import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import { type DashboardHubReads, useDashboardHost } from './host'

export const DAY_MS = 24 * 60 * 60_000
export const SERIES_FRESH_MS = 60_000
const MAX_POINTS = 400

/** Every series of a device; without a device nothing is asked. */
export function useSeriesList(
  callerId: string,
  deviceId: number | undefined,
  /** `false` holds the read back; what was already read stays. */
  reachable = true,
): UseQueryResult<readonly DeviceHistorySeriesInfo[]> {
  const client = useDashboardHost().useHub()
  return useQuery({
    queryKey: ['dashboards', callerId, 'series', deviceId],
    staleTime: SERIES_FRESH_MS,
    enabled: deviceId !== undefined && reachable,
    queryFn: async (): Promise<readonly DeviceHistorySeriesInfo[]> =>
      deviceId === undefined ? [] : client.deviceHistory.listSeries.query({ deviceId }),
  })
}

interface SeriesSpan {
  readonly from: number
  readonly to: number
}

export interface SeriesQuestion {
  readonly deviceId: number
  readonly key: string
  readonly window: SeriesSpan
}

export const readSeries = (
  client: DashboardHubReads,
  { deviceId, key, window }: SeriesQuestion,
): Promise<DeviceHistoryQueryResult> =>
  client.deviceHistory.query.query({
    deviceId,
    key,
    ...window,
    resolution: 'auto',
    maxPoints: MAX_POINTS,
  })
