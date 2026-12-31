/** What a widget reads on its own, beside the tiles of the page. */
import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { callFailureOf } from './call-failure'
import { useDashboardHost, useHostSeen } from './host'
import { NOT_READY_RETRY } from './read-errors'

/** What was read before stays while the hub does not answer. */
export type WidgetRead<T> =
  | { readonly status: 'pending' }
  | { readonly status: 'denied' }
  | { readonly status: 'failed'; readonly retry: () => void }
  /** `stale`: read before, and it could not be read again. */
  | { readonly status: 'ok'; readonly data: T; readonly stale?: true }

export interface WidgetReadOptions<T> {
  readonly key: readonly unknown[]
  readonly read: () => Promise<T>
  /** Read again this often, while the page is looked at; it may depend on the last answer. */
  readonly everyMs: number | ((last: T | undefined) => number)
  readonly enabled?: boolean
}

export function useWidgetRead<T>(options: WidgetReadOptions<T>): WidgetRead<T> {
  const { key, read, everyMs, enabled = true } = options
  const callerId = useDashboardHost().personId
  const seen = useHostSeen()
  const query = useQuery({
    queryKey: ['dashboards', callerId, ...key],
    queryFn: read,
    enabled,
    networkMode: 'always',
    // Nobody looking, nothing asked again.
    refetchInterval: ({ state }) =>
      seen && (typeof everyMs === 'number' ? everyMs : everyMs(state.data)),
    refetchOnWindowFocus: 'always',
    ...NOT_READY_RETRY,
  })
  const wasSeen = useRef(seen)
  const { refetch } = query
  useEffect(() => {
    const back = seen && !wasSeen.current
    wasSeen.current = seen
    if (back && enabled) void refetch({ cancelRefetch: false })
  }, [seen, enabled, refetch])
  return widgetReadOf(query)
}

type Answer<T> = Pick<UseQueryResult<T>, 'data' | 'isError' | 'error' | 'refetch'>

export function widgetReadOf<T>({ data, isError, error, refetch }: Answer<T>): WidgetRead<T> {
  // Asked first: a right that was taken away also takes what was read with it.
  if (isError && callFailureOf(error).code === 'no-access') return { status: 'denied' }
  if (data !== undefined) return { status: 'ok', data, ...(isError && { stale: true }) }
  return isError ? { status: 'failed', retry: () => void refetch() } : { status: 'pending' }
}
