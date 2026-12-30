/**
 * What the hub says of the conditions of the widgets, asked together. Asked again when a device one of
 * them reads changes, and at an interval, since a condition can read the clock. Until the hub answers,
 * and when it cannot tell, a widget is shown; a read that fails changes nothing.
 */
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { devicesRead } from '../model/visibility'
import { useHostSeen } from './host'
import { useLiveRead } from './live-read'
import type { DashboardCondition, DashboardsPort, DashboardVerdict } from './port'
import { SAFETY_READ_MS } from './safety-read'
import { useDashboardsPort } from './use-dashboards'

export type VerdictOf = (widgetId: string) => DashboardVerdict | undefined

export function useVerdicts(
  callerId: string,
  conditions: readonly DashboardCondition[],
): VerdictOf {
  const port = useDashboardsPort()
  return useJudgedVerdicts(callerId, conditions, (asked) => port.judgeConditions(asked))
}

/** The same, for who reaches the hub without a whole dashboards port. */
export function useJudgedVerdicts(
  callerId: string,
  conditions: readonly DashboardCondition[],
  judge: DashboardsPort['judgeConditions'],
): VerdictOf {
  const seen = useHostSeen()
  const asked = JSON.stringify(conditions)
  const queryKey = useMemo(() => ['dashboards', callerId, 'verdicts', asked], [callerId, asked])
  const read = useQuery({
    queryKey,
    queryFn: () => judge(conditions),
    enabled: conditions.length > 0,
    networkMode: 'always',
    refetchInterval: seen ? SAFETY_READ_MS : false,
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
