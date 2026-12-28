/**
 * The history the hub keeps of one device, read the way it allows a person to: one device and one
 * series at a time. The hub answers whoever may view the device. The reads of the library ask for
 * several at once, and first whether the history is installed: both are for administrators.
 */
import type { DeviceHistoryQueryResult, DeviceHistorySeriesInfo } from '@dominevo/types'
import { HISTORY_WINDOW_MS, type HistoryWindow, useTrpcClient } from '@dominevo/ui-library'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'

export const DAY_MS = HISTORY_WINDOW_MS['24h']
export const SERIES_FRESH_MS = 60_000
const MAX_POINTS = 400

/** Every series of a device; without a device nothing is asked. */
export function useSeriesList(
  callerId: string,
  deviceId: number | undefined,
): UseQueryResult<readonly DeviceHistorySeriesInfo[]> {
  const client = useTrpcClient()
  return useQuery({
    queryKey: ['dashboards', callerId, 'series', deviceId],
    staleTime: SERIES_FRESH_MS,
    enabled: deviceId !== undefined,
    queryFn: async (): Promise<readonly DeviceHistorySeriesInfo[]> =>
      deviceId === undefined ? [] : client.deviceHistory.listSeries.query({ deviceId }),
  })
}

export interface SeriesQuestion {
  readonly deviceId: number
  readonly key: string
  readonly window: HistoryWindow
}

export const readSeries = (
  client: ReturnType<typeof useTrpcClient>,
  { deviceId, key, window }: SeriesQuestion,
): Promise<DeviceHistoryQueryResult> =>
  client.deviceHistory.query.query({
    deviceId,
    key,
    ...window,
    resolution: 'auto',
    maxPoints: MAX_POINTS,
  })
