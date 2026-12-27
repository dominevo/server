/**
 * The last day of a device, read the way the hub allows a person to: one device and one series at a
 * time (`listSeries`, `query`). The library's history view asks for several at once, which is for
 * administrators.
 */
import type { DeviceHistoryQueryManyEntry, DeviceHistorySeriesInfo } from '@dominevo/types'
import {
  anchorNow,
  chartKeys,
  groupDeviceSeries,
  HISTORY_WINDOW_MS,
  HistoryChart,
  type HistoryReads,
  humanizeName,
  Skeleton,
  useTrpcClient,
} from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { callFailureOf } from '../data/call-failure'
import { NotReadLink } from '../widgets/TileCard'

const DAY_MS = HISTORY_WINDOW_MS['24h']
const MAX_POINTS = 400
const FRESH_MS = 60_000

const chartsOf = (list: readonly DeviceHistorySeriesInfo[]) =>
  groupDeviceSeries(list, humanizeName).flatMap((section) => section.charts)

export interface DetailHistoryProps {
  readonly callerId: string
  readonly deviceId: number
}

export function DetailHistory({ callerId, deviceId }: DetailHistoryProps): ReactNode {
  const { t } = useTranslation()
  const client = useTrpcClient()
  const to = anchorNow(Date.now(), DAY_MS)
  const window = useMemo(() => ({ from: to - DAY_MS, to }), [to])
  const list = useQuery({
    queryKey: ['dashboards', callerId, 'series', deviceId],
    staleTime: FRESH_MS,
    queryFn: () => client.deviceHistory.listSeries.query({ deviceId }),
  })
  const charts = useMemo(() => chartsOf(list.data ?? []), [list.data])
  const reads = useQuery({
    queryKey: ['dashboards', callerId, 'history', deviceId, chartKeys(charts), to],
    enabled: charts.length > 0,
    staleTime: FRESH_MS,
    placeholderData: (before) => before,
    queryFn: async (): Promise<HistoryReads> => {
      const read = async (key: string): Promise<readonly [string, DeviceHistoryQueryManyEntry]> => {
        try {
          const result = await client.deviceHistory.query.query({
            deviceId,
            key,
            ...window,
            resolution: 'auto',
            maxPoints: MAX_POINTS,
          })
          return [key, { ok: true, result }]
        } catch {
          // One series that fails does not hide the others.
          return [key, { ok: false, error: t('dashboards.chart.failed') }]
        }
      }
      const current = new Map(await Promise.all(chartKeys(charts).map(read)))
      return { current, previous: null, shiftMs: 0 }
    },
  })
  if (list.isPending) return <Skeleton className="h-32 w-full rounded-xl" />
  if (list.isError) {
    const refused = callFailureOf(list.error).code === 'no-access'
    return (
      <p className="text-sm text-foreground-muted">
        {refused ? (
          t('dashboards.tile.unavailable')
        ) : (
          <NotReadLink onPress={() => void list.refetch()} />
        )}
      </p>
    )
  }
  if (charts.length === 0) {
    return <p className="text-sm text-foreground-muted">{t('dashboards.detail.noHistory')}</p>
  }
  return (
    <div className="flex flex-col gap-4">
      {charts.map((spec) => (
        <HistoryChart
          key={spec.id}
          spec={spec}
          entryFor={(key) => reads.data?.current.get(key)}
          reads={reads.data ?? null}
          window={window}
          compare={false}
          syncKey={`detail:${deviceId}`}
        />
      ))}
    </div>
  )
}
