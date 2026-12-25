/** The last 24 hours of one reading of a device, from the history the hub keeps. */
import type { DeviceHistorySeriesInfo } from '@dominevo/types'
import {
  anchorNow,
  HISTORY_WINDOW_MS,
  linePoints,
  readItemId,
  useDeviceSeriesList,
  useHistoryReads,
} from '@dominevo/ui-library'
import { useMemo } from 'react'

const DAY_MS = HISTORY_WINDOW_MS['24h']

export interface DayPoint {
  readonly x: number
  readonly v: number | null
}

/** An unanswered read is `pending`, never `none`. */
export type DaySeries =
  | { readonly status: 'pending' | 'none' | 'failed' }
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
  const { presence, list } = useDeviceSeriesList(deviceId)
  const info = list.status === 'ok' ? chosen(list.data, key) : undefined
  const to = anchorNow(Date.now(), DAY_MS)
  const window = useMemo(() => ({ from: to - DAY_MS, to }), [to])
  const items = useMemo(() => (info ? [{ deviceId, key: info.key }] : []), [deviceId, info])
  const reads = useHistoryReads(items, window, false, info !== undefined)
  return useMemo<DaySeries>(() => {
    if (presence === 'absent' || (list.status === 'ok' && !info)) return { status: 'none' }
    if (list.status === 'error' || reads.status === 'error') return { status: 'failed' }
    if (!info || reads.status === 'pending') return { status: 'pending' }
    const entry = reads.data.current.get(readItemId({ deviceId, key: info.key }))
    if (entry?.ok !== true) return { status: entry ? 'failed' : 'pending' }
    const { points } = linePoints(info, entry.result, window.from, Math.min(window.to, Date.now()))
    return { status: 'ok', unit: info.unit, points: points.map(({ t, v }) => ({ x: t, v })) }
  }, [presence, list, info, reads, deviceId, window])
}
