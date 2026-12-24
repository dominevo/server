/**
 * use-agenda-more — the Agenda's reading past its first window. Reaching the end of the list asks for one window
 * more, and so does an agenda with nothing listed yet. Every window is a read of its own, within what the hub answers
 * in one read: the windows already on screen stay there while the next loads and when its read fails, and a retry
 * repeats only the window that failed.
 */
import { useCallback, useMemo, useState } from 'react'
import { AGENDA_MAX_WINDOWS, agendaProgress, mergeWindows, nextAgendaWindows, type AgendaMoreState } from './agenda-more.js'
import { agendaRange, agendaWindowRange, fetchWindow, type DayRange } from './calendar-nav.js'
import type { CalendarEvent } from './calendar-types.js'
import { useCalendarEventsFurther, type HubRead } from './use-calendar-data.js'

/** What the Agenda list is told about its end. */
export interface AgendaMore {
  readonly state: AgendaMoreState
  /** More days may still be asked for. */
  readonly hasMore: boolean
  readonly onEndReached: () => void
  /** Reads again the window that failed, and only that one. */
  readonly onRetry: () => void
}

export interface AgendaReading {
  /** The days on screen. */
  readonly range: DayRange
  readonly eventsRead: HubRead<readonly CalendarEvent[]>
  readonly more: AgendaMore
}

type EventsRead = HubRead<readonly CalendarEvent[]>

/** The read of the Agenda's window number `index`; nothing is read while it is not `wanted`. */
function useFurtherWindow(index: number, wanted: boolean, todayMs: number): EventsRead {
  return useCalendarEventsFurther(useMemo(() => (wanted ? fetchWindow(agendaWindowRange(todayMs, index)) : null), [wanted, todayMs, index]))
}

/** `first` is the read of the first window; nothing more is read while `active` is false. */
export function useAgendaMore(active: boolean, todayMs: number, first: EventsRead): AgendaReading {
  const [requested, setRequested] = useState(1)
  // One hook per window past the first, AGENDA_MAX_WINDOWS in all: a hook cannot be called a varying number of times.
  const second = useFurtherWindow(1, active && requested > 1, todayMs)
  const third = useFurtherWindow(2, active && requested > 2, todayMs)
  const fourth = useFurtherWindow(3, active && requested > 3, todayMs)
  const fifth = useFurtherWindow(4, active && requested > 4, todayMs)
  const sixth = useFurtherWindow(5, active && requested > 5, todayMs)
  const reads: readonly EventsRead[] = [first, second, third, fourth, fifth, sixth].slice(0, AGENDA_MAX_WINDOWS)
  const answers = reads.map((read) => ({ answered: read.data !== undefined, isError: read.isError }))
  // The first window's own wait and failure are the screen's to draw: here it only has to be there.
  const { loaded: reached, state } = agendaProgress([{ answered: true, isError: false }, ...answers.slice(1)], requested)
  const loaded = Math.max(1, reached)

  // A read hands a new object at every render; its data and its `refetch` are what stay the same.
  const lists = useMemo(
    () => [first.data, second.data, third.data, fourth.data, fifth.data, sixth.data],
    [first.data, second.data, third.data, fourth.data, fifth.data, sixth.data],
  )
  const refetches = useMemo(
    () => [first.refetch, second.refetch, third.refetch, fourth.refetch, fifth.refetch, sixth.refetch],
    [first.refetch, second.refetch, third.refetch, fourth.refetch, fifth.refetch, sixth.refetch],
  )
  const onEndReached = useCallback(() => setRequested((now) => (now === loaded ? (nextAgendaWindows(now) ?? now) : now)), [loaded])
  const onRetry = useCallback(() => refetches[loaded]?.(), [refetches, loaded])
  const refetch = useCallback(() => refetches.slice(0, requested).forEach((again) => again()), [refetches, requested])

  const range = useMemo(() => agendaRange(todayMs, loaded), [todayMs, loaded])
  const data = useMemo(() => (lists[0] === undefined ? undefined : mergeWindows(lists.slice(0, loaded).map((list) => list ?? []))), [lists, loaded])
  const eventsRead = useMemo<EventsRead>(() => ({ data, isError: first.isError, paused: first.paused, refetch }), [data, first.isError, first.paused, refetch])
  const more = useMemo<AgendaMore>(() => ({ state, hasMore: requested < AGENDA_MAX_WINDOWS, onEndReached, onRetry }), [state, requested, onEndReached, onRetry])
  return { range, eventsRead, more }
}
