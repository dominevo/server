/** The calendars of the hub and what is on them, for who may read them. */
import type { CalendarEntry, CalendarEvent } from '@dominevo/types'
import { useTrpcClient } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../contexts/auth-context'
import { AGENDA_DAYS, midnight } from '../model/agenda'
import { callFailureOf } from './call-failure'
import { NOT_READY_RETRY } from './read-errors'

const CALENDARS_READ_MS = 5 * 60_000

/** What was read before stays while the hub does not answer. */
export type CalendarsRead<T> =
  | { readonly status: 'pending' }
  | { readonly status: 'denied' }
  | { readonly status: 'failed'; readonly retry: () => void }
  | { readonly status: 'ok'; readonly data: T }

function useCalendarsQuery<T>(key: readonly unknown[], read: () => Promise<T>): CalendarsRead<T> {
  const callerId = useAuth().user?.id
  const { data, isError, error, refetch } = useQuery({
    queryKey: ['dashboards', callerId, 'calendars', ...key],
    queryFn: read,
    networkMode: 'always',
    refetchInterval: CALENDARS_READ_MS,
    refetchOnWindowFocus: 'always',
    ...NOT_READY_RETRY,
  })
  // Asked first: a right that was taken away also takes what was read with it.
  if (isError && callFailureOf(error).code === 'no-access') return { status: 'denied' }
  if (data !== undefined) return { status: 'ok', data }
  return isError ? { status: 'failed', retry: () => void refetch() } : { status: 'pending' }
}

export function useCalendars(): CalendarsRead<readonly CalendarEntry[]> {
  const client = useTrpcClient()
  return useCalendarsQuery(['list'], () => client.calendarsRead.listCalendars.query())
}

/** The next events, of every calendar when none is chosen. */
export function useNextEvents(
  calendarIds: readonly string[],
  now: number,
): CalendarsRead<readonly CalendarEvent[]> {
  const client = useTrpcClient()
  const startMs = midnight(now)
  return useCalendarsQuery(['events', startMs, ...calendarIds], () =>
    client.calendarsRead.listEvents.query({
      startMs,
      endMs: midnight(now, AGENDA_DAYS),
      ...(calendarIds.length > 0 && { calendarIds: [...calendarIds] }),
    }),
  )
}
