/**
 * What the hub says of the conditions of the widgets, asked together. Asked again when a device one of
 * them reads changes, and at an interval, since a condition can read the clock. Until the hub answers,
 * and when it cannot tell, a widget is shown; a read that fails changes nothing.
 */
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { devicesRead } from '../model/visibility'
import { useLiveRead } from './live-read'
import { SAFETY_READ_MS } from './safety-read'
import type { DashboardCondition, DashboardVerdict } from './port'
import { useDashboardsPort } from './use-dashboards'

export type VerdictOf = (widgetId: string) => DashboardVerdict | undefined

export function useVerdicts(
  callerId: string,
  conditions: readonly DashboardCondition[],
): VerdictOf {
  const port = useDashboardsPort()
  const asked = JSON.stringify(conditions)
  const queryKey = useMemo(() => ['dashboards', callerId, 'verdicts', asked], [callerId, asked])
  const read = useQuery({
    queryKey,
    queryFn: () => port.judgeConditions(conditions),
    enabled: conditions.length > 0,
    networkMode: 'always',
    refetchInterval: SAFETY_READ_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    // While a page is edited, what was said of its other widgets stays. Never of another person.
    placeholderData: (before, query) => (query?.queryKey[1] === callerId ? before : undefined),
  })
  const devices = useMemo(() => devicesRead(conditions), [conditions])
  useLiveRead({ queryKey, read, devices })
  const { data } = read
  return useMemo(() => {
    const verdicts = new Map(data?.map(({ widgetId, verdict }) => [widgetId, verdict] as const))
    return (widgetId) => verdicts.get(widgetId)
  }, [data])
}
