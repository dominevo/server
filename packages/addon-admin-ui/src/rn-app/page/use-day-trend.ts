/** The last day of the reading a sensor's tile says, from the history the hub keeps. */
import type { DeviceTile } from '@dominevo/types'
import { useQuery } from '@tanstack/react-query'
import { useDashboardHost, useHostSeen, useHubConnected } from '../../dashboards/data/host'
import { DAY_MS, readSeries, useSeriesList } from '../../dashboards/data/use-series'
import { chartedReadingOf } from '../../dashboards/model/tile-reading'
import type { DayTrend } from '../map/context'
import { trendOf } from '../map/trend'
import { PERSON } from '../native-host'

/** A day moves slowly: it is read again this often. */
const AGAIN_MS = 5 * 60_000

interface TrendOfDevice {
  /** Absent = no line is drawn for this tile, and nothing is asked. */
  readonly tile: DeviceTile | undefined
  readonly deviceId: number | undefined
  /** The reading the widget was set to; else the one the tile says. */
  readonly seriesKey: string | undefined
}

export function useDayTrend({ tile, deviceId, seriesKey }: TrendOfDevice): DayTrend | null {
  const { useHub, language } = useDashboardHost()
  const client = useHub()
  const seen = useHostSeen()
  const connected = useHubConnected()
  const wanted = tile === undefined ? undefined : deviceId
  const shown = tile === undefined ? undefined : chartedReadingOf(tile, language).shown?.key
  const list = useSeriesList(PERSON, wanted)
  const gauges = list.data?.filter((one) => one.scope === '' && one.kind === 'gauge') ?? []
  const key = seriesKey ?? shown
  const info = key === undefined ? gauges[0] : gauges.find((one) => one.key === key)
  const read = useQuery({
    queryKey: ['dashboards', PERSON, 'trend', wanted, info?.key],
    enabled: wanted !== undefined && info !== undefined && seen && connected,
    refetchInterval: seen ? AGAIN_MS : false,
    queryFn: async (): Promise<DayTrend | null> => {
      if (wanted === undefined || !info) return null
      const to = Date.now()
      const window = { from: to - DAY_MS, to }
      const result = await readSeries(client, { deviceId: wanted, key: info.key, window })
      const trend = trendOf({ info, result, ...window })
      if (!trend) return null
      const other = shown !== undefined && info.key !== shown ? info.displayName : null
      return { ...trend, unit: info.unit, other }
    },
  })
  return wanted === undefined ? null : (read.data ?? null)
}
