/**
 * use-calendar-data — the hub reads and writes of the Calendar app: the calendars (`calendars-read`), the events of a
 * window, and create / update / delete through `calendars-edit`. The hub mounts both under camelCase names.
 *
 * A read that fails is an error the screen says, never an empty calendar. A hub with no calendars feature answers
 * `null`: a real answer of "nothing here"; an answer that has not come is `undefined`.
 */
import { useCapMutation, useCapQuery } from '@dominevo/viewer-kit'
import { useCallback, useMemo } from 'react'
import { answerOf, type AnswerState } from './calendar-answers.js'
import { isHidden, type CalendarPrefs } from './calendar-prefs.js'
import { useKitFeature } from './kit-parts.js'
import type { CalendarEntry, CalendarEvent, CalendarEventDraft, CalendarEventUpdateDraft, MoveAnswer, MoveInput, CalendarWriteResult } from './calendar-types.js'

const CALENDARS_STALE_MS = 30_000
const EVENTS_STALE_MS = 15_000
const CALENDARS_EDIT_FEATURE = 'calendars.edit'

export interface HubRead<T> {
  /** `undefined` until the hub answered. */
  readonly data: T | undefined
  readonly isError: boolean
  /** The read is waiting for the network: it is neither answered nor failed. */
  readonly paused: boolean
  readonly refetch: () => void
}

export interface EventWindow {
  readonly startMs: number
  readonly endMs: number
}

/** Every calendar the hub lists that is switched on, hub-hidden ones left out. */
export function useCalendars(): HubRead<readonly CalendarEntry[]> {
  const query = useCapQuery<readonly CalendarEntry[] | null>('calendarsRead', 'listCalendars', undefined, {
    retry: false,
    staleTimeMs: CALENDARS_STALE_MS,
  })
  const raw = query.data
  const data = useMemo(() => (raw === undefined ? undefined : (raw ?? []).filter((calendar) => calendar.enabled && calendar.visible)), [raw])
  const { refetch } = query
  return { data, isError: query.isError, paused: query.isPending && !query.isFetching, refetch: useCallback(() => void refetch(), [refetch]) }
}

/** The events of `[startMs, endMs)` of every calendar; the previous window stays up while the next loads. */
export function useCalendarEvents(window: EventWindow): HubRead<readonly CalendarEvent[]> {
  const input = useMemo<EventWindow>(() => ({ startMs: window.startMs, endMs: window.endMs }), [window.startMs, window.endMs])
  const query = useCapQuery<readonly CalendarEvent[] | null>('calendarsRead', 'listEvents', input, {
    retry: false,
    keepPrevious: true,
    staleTimeMs: EVENTS_STALE_MS,
  })
  const raw = query.data
  const data = useMemo(() => (raw === undefined ? undefined : (raw ?? [])), [raw])
  const { refetch } = query
  return { data, isError: query.isError, paused: query.isPending && !query.isFetching, refetch: useCallback(() => void refetch(), [refetch]) }
}

const NO_WINDOW: EventWindow = { startMs: 0, endMs: 0 }

/** The events of a window read only to find one event (a link to it); nothing is read while `window` is `null`. */
export function useCalendarEventLookup(window: EventWindow | null): HubRead<readonly CalendarEvent[]> {
  const input = useMemo<EventWindow>(() => (window === null ? NO_WINDOW : { startMs: window.startMs, endMs: window.endMs }), [window])
  const query = useCapQuery<readonly CalendarEvent[] | null>('calendarsRead', 'listEvents', input, { enabled: window !== null, retry: false, staleTimeMs: EVENTS_STALE_MS })
  const raw = window === null ? undefined : query.data
  const data = useMemo(() => (raw === undefined ? undefined : (raw ?? [])), [raw])
  const { refetch } = query
  return { data, isError: window !== null && query.isError, paused: query.isPending && !query.isFetching, refetch: useCallback(() => void refetch(), [refetch]) }
}

/**
 * The events of a longer window the Agenda asks for past its first one; nothing is read while `window` is `null`.
 * It keeps no previous answer: `data` is always of the window asked, so a caller can tell what has arrived.
 */
export function useCalendarEventsFurther(window: EventWindow | null): HubRead<readonly CalendarEvent[]> {
  return useCalendarEventLookup(window)
}

/** The events of calendars the person has not hidden on this device. */
export function useShownEvents(events: readonly CalendarEvent[] | undefined, prefs: CalendarPrefs): readonly CalendarEvent[] {
  return useMemo(() => (events ?? []).filter((event) => !isHidden(prefs, event.calendarId)), [events, prefs])
}

/** What the hub says about this session's `calendars.edit`: `answers` is whether it has said, `granted` whether it allows. */
export interface EditFeature {
  readonly granted: boolean
  readonly answer: AnswerState
}

/** Whether this session may create, change and delete events; until the hub has answered, "may not edit" is not yet a fact. */
export function useEditFeature(): EditFeature {
  const state = useKitFeature(CALENDARS_EDIT_FEATURE)
  return {
    granted: state === 'granted',
    answer: answerOf({ hasData: state === 'granted' || state === 'denied', isError: state === 'unavailable', paused: false }),
  }
}

export interface CreateInput {
  readonly calendarId: string
  readonly event: CalendarEventDraft
}
export interface UpdateInput {
  readonly calendarId: string
  readonly eventId: string
  /** The reminder fields of an update: absent leaves them, `null` takes the event back to saying nothing of its own. */
  readonly event: CalendarEventUpdateDraft
}
export interface RemoveInput {
  readonly calendarId: string
  readonly eventId: string
}

export interface EventWriters {
  readonly create: (input: CreateInput) => Promise<CalendarWriteResult>
  readonly update: (input: UpdateInput) => Promise<CalendarWriteResult>
  readonly remove: (input: RemoveInput) => Promise<CalendarWriteResult>
  /** A refusal is the answer; a transport failure throws. */
  readonly move: (input: MoveInput) => Promise<MoveAnswer>
  /** Read the events window again (after a move whose outcome the person must check). */
  readonly reload: () => void
  readonly saving: boolean
  readonly deleting: boolean
}

/** The four writes (create, update, remove, move). A typed refusal comes back as the answer; a transport failure throws. The events window is read again after an accepted write. */
export function useEventWriters(refreshEvents: () => void): EventWriters {
  const create = useCapMutation<CreateInput, CalendarWriteResult>('calendarsEdit', 'createEvent')
  const update = useCapMutation<UpdateInput, CalendarWriteResult>('calendarsEdit', 'updateEvent')
  const remove = useCapMutation<RemoveInput, CalendarWriteResult>('calendarsEdit', 'deleteEvent')
  const moveEvent = useCapMutation<MoveInput, MoveAnswer>('calendarsEdit', 'moveEvent')
  const refreshed = useCallback(
    (result: CalendarWriteResult): CalendarWriteResult => {
      if (result.ok) refreshEvents()
      return result
    },
    [refreshEvents],
  )
  // A move whose outcome is unknown may have happened: the ranges are read again so the screen shows what is true.
  const movedRefresh = useCallback(
    (result: MoveAnswer): MoveAnswer => {
      if (result.ok || result.outcomeUnknown === true) refreshEvents()
      return result
    },
    [refreshEvents],
  )
  const { mutateAsync: createAsync } = create
  const { mutateAsync: moveAsync } = moveEvent
  const { mutateAsync: updateAsync } = update
  const { mutateAsync: removeAsync } = remove
  return {
    create: useCallback((input) => createAsync(input).then(refreshed), [createAsync, refreshed]),
    update: useCallback((input) => updateAsync(input).then(refreshed), [updateAsync, refreshed]),
    remove: useCallback((input) => removeAsync(input).then(refreshed), [removeAsync, refreshed]),
    move: useCallback((input) => moveAsync(input).then(movedRefresh), [moveAsync, movedRefresh]),
    reload: refreshEvents,
    saving: create.isPending || update.isPending || moveEvent.isPending,
    deleting: remove.isPending,
  }
}
