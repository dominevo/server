/**
 * The reads of "Chart and details": asked only while it is open, one per device, reading and period,
 * and kept for a while.
 */
import { type DeviceHistorySeriesInfo, deviceTransitionsCapability } from '@dominevo/types'
import { useCapClient } from '@dominevo/viewer-kit'
import { useQuery } from '@tanstack/react-query'
import { useDashboardHost, useHubConnected } from '../../dashboards/data/host'
import { DAY_MS, readSeries } from '../../dashboards/data/use-series'
import { PERSON } from '../native-host'
import { type Chart, chartOf } from './chart'

export const PERIODS = {
  day: { span: DAY_MS, slots: 48 },
  week: { span: 7 * DAY_MS, slots: 168 },
} as const
export type Period = keyof typeof PERIODS

const KEPT_MS = 5 * 60_000
const READ_DEADLINE_MS = 20_000
const ROWS = 50
const SHOWN = 5

export interface ChartRead {
  readonly from: number
  readonly to: number
  /** `null`: the hub answered, and nothing was measured. */
  readonly chart: Chart | null
}

export function useChart(deviceId: number, info: DeviceHistorySeriesInfo, period: Period) {
  const client = useDashboardHost().useHub()
  const connected = useHubConnected()
  return useQuery({
    queryKey: ['dashboards', PERSON, 'chart', deviceId, info.key, period],
    enabled: connected,
    staleTime: KEPT_MS,
    queryFn: async (): Promise<ChartRead> => {
      const { span, slots } = PERIODS[period]
      const to = Date.now()
      const window = { from: to - span, to }
      const result = await readSeries(client, { deviceId, key: info.key, window })
      return { ...window, chart: chartOf({ info, result, ...window, slots }) }
    },
  })
}

/**
 * The last times a lock was opened: what the lock reported, and the unlocks somebody sent. `null` =
 * this hub keeps no such history.
 */
export function useOpenings(deviceId: number) {
  const client = useCapClient()
  const connected = useHubConnected()
  return useQuery({
    queryKey: ['dashboards', PERSON, 'openings', deviceId],
    enabled: connected,
    staleTime: 60_000,
    queryFn: async () => {
      const answer = await client.query(
        'deviceTransitions',
        'listTransitions',
        { deviceId, capName: 'lock-control', limit: ROWS },
        { deadlineMs: READ_DEADLINE_MS },
      )
      if (answer === null) return null
      const page = deviceTransitionsCapability.methods.listTransitions.output.parse(answer)
      const openings = page.transitions.filter(
        ({ actor, field, to, command, outcome }) =>
          (actor.kind === 'device' && field === 'state' && to === 'unlocked') ||
          (command?.method === 'unlock' && outcome === 'ok'),
      )
      return { openings: openings.slice(0, SHOWN), more: page.nextCursor !== null }
    },
  })
}
