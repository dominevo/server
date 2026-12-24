/**
 * use-agenda-more — the Agenda's reading past its first window. Reaching the end of the list asks for one window
 * more; an agenda with nothing in its first window looks as far as it may at once. The windows already on screen stay
 * there while the next loads and when its read fails.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AGENDA_MAX_WINDOWS, agendaMoreState, nextAgendaWindows, type AgendaMoreState } from './agenda-more.js'
import { agendaRange, fetchWindow, type DayRange } from './calendar-nav.js'
import type { CalendarEvent } from './calendar-types.js'
import { useCalendarEventsFurther, type HubRead } from './use-calendar-data.js'

/** What the Agenda list is told about its end. */
export interface AgendaMore {
  readonly state: AgendaMoreState
  /** More days may still be asked for. */
  readonly hasMore: boolean
  readonly onEndReached: () => void
  /** Nothing is listed: look as far as the Agenda may, in one read. */
  readonly onNothingListed: () => void
  readonly onRetry: () => void
}

export interface AgendaReading {
  /** The days on screen. */
  readonly range: DayRange
  readonly eventsRead: HubRead<readonly CalendarEvent[]>
  readonly more: AgendaMore
}

interface Further {
  readonly windows: number
  readonly fromMs: number
  readonly events: readonly CalendarEvent[]
}

/** `first` is the read of the first window; nothing more is read while `active` is false. */
export function useAgendaMore(active: boolean, todayMs: number, first: HubRead<readonly CalendarEvent[]>): AgendaReading {
  const [requested, setRequested] = useState(1)
  const [further, setFurther] = useState<Further | null>(null)
  const wanted = useMemo(() => (active && requested > 1 ? fetchWindow(agendaRange(todayMs, requested)) : null), [active, requested, todayMs])
  const furtherRead = useCalendarEventsFurther(wanted)
  const answered = furtherRead.isError ? undefined : furtherRead.data
  useEffect(() => {
    if (wanted !== null && answered !== undefined) setFurther({ windows: requested, fromMs: todayMs, events: answered })
    // `wanted` stands for `requested` and `todayMs`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, answered])
  const kept = further !== null && further.fromMs === todayMs ? further : null
  const loaded = kept?.windows ?? 1
  const state = agendaMoreState({ requested, loaded, isError: furtherRead.isError })
  const onEndReached = useCallback(() => setRequested((now) => (now === loaded ? (nextAgendaWindows(now) ?? now) : now)), [loaded])
  const onNothingListed = useCallback(() => setRequested((now) => (now === loaded ? AGENDA_MAX_WINDOWS : now)), [loaded])
  const { refetch: refetchFirst } = first
  const { refetch: refetchFurther } = furtherRead
  const refetch = useCallback(() => {
    refetchFirst()
    if (wanted !== null) refetchFurther()
  }, [refetchFirst, refetchFurther, wanted])
  const range = useMemo(() => agendaRange(todayMs, loaded), [todayMs, loaded])
  const eventsRead = useMemo<HubRead<readonly CalendarEvent[]>>(
    () => ({ data: kept?.events ?? first.data, isError: first.isError, paused: first.paused, refetch }),
    [kept, first.data, first.isError, first.paused, refetch],
  )
  const more = useMemo<AgendaMore>(
    () => ({ state, hasMore: requested < AGENDA_MAX_WINDOWS, onEndReached, onNothingListed, onRetry: refetchFurther }),
    [state, requested, onEndReached, onNothingListed, refetchFurther],
  )
  return { range, eventsRead, more }
}
