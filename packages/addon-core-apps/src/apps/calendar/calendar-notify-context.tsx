/**
 * calendar-notify-context — the person's own calendar notifications (`calendarNotifications.getMine` / `setMine`), read
 * once for the whole app: the Notifications page, the page of one calendar and the event form show the same answer.
 *
 * Only what the hub confirmed is ever shown, and it is held in one place: the answer of a read and the answer of a change
 * are both `accept`ed there. A change is a function of the newest answer, run when its turn comes: the changes go one at a
 * time and in the order they were made, so one that sends a whole value builds it on what the change before it left. A change
 * that failed leaves the confirmed values up, raises `saveFailed` and reads the hub again before the next one goes. An
 * answer that has not come is `pending`, never "off" or "empty"; a hub without the capability refuses the read as an
 * unknown procedure (or answers `null`), which is `absent`.
 */
import { useCapMutation, useCapQuery, type KitQueryResult } from '@dominevo/viewer-kit'
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { isUnknownProcedure } from './calendar-hub-errors.js'
import type { CalendarNotificationsAnswer, CalendarNotificationsPatch } from './calendar-types.js'

/** One change: the patch to send, given what the hub holds when its turn comes; `null` when there is nothing left to change. */
export type NotifyChange = (newest: CalendarNotificationsAnswer) => CalendarNotificationsPatch | null

/** Where the read stands: not answered yet, failed, answered "no such thing on this hub", or answered. */
export type NotifyRead = 'pending' | 'failed' | 'absent' | 'ready'

export interface CalendarNotify {
  readonly read: NotifyRead
  /** The hub's last confirmed answer; `null` until `read` is `ready`. */
  readonly answer: CalendarNotificationsAnswer | null
  /** A change is on its way: the controls wait for its answer. */
  readonly saving: boolean
  /** The last change did not reach the hub or was refused; what is on screen is what the hub holds. */
  readonly saveFailed: boolean
  /** Sends one change. Resolves `true` once the hub holds it. */
  readonly save: (change: NotifyChange) => Promise<boolean>
  /** Reads the hub again (after a failed read). */
  readonly retry: () => void
  /** Reads the hub again behind the values shown; nothing while the first read is still on its way. */
  readonly refresh: () => void
  /** The calendar whose own page is open. */
  readonly openCalendarId: string | null
  readonly openCalendar: (calendarId: string) => void
}

const STALE_MS = 30_000
const NO_INPUT = {}

/** Outside the provider there is no notifications feature to show: the same as a hub that has none. */
const ABSENT: CalendarNotify = {
  read: 'absent',
  answer: null,
  saving: false,
  saveFailed: false,
  save: () => Promise.resolve(false),
  retry: () => undefined,
  refresh: () => undefined,
  openCalendarId: null,
  openCalendar: () => undefined,
}

const NotifyContext = createContext<CalendarNotify>(ABSENT)

type NotifyQuery = KitQueryResult<CalendarNotificationsAnswer | null>

/** The answer a `refetch` brought; `null` when it failed. The kit types its result as unknown, so it is matched with the query's own data. */
function isNotifyAnswer(value: unknown): value is CalendarNotificationsAnswer {
  return typeof value === 'object' && value !== null && 'settings' in value && 'destinationOptions' in value && 'suggestedReminders' in value
}
function answerOfRefetch(result: unknown): CalendarNotificationsAnswer | null {
  if (typeof result !== 'object' || result === null || !('data' in result) || ('isError' in result && result.isError === true)) return null
  return isNotifyAnswer(result.data) ? result.data : null
}

export function CalendarNotifyProvider({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  const query: NotifyQuery = useCapQuery<CalendarNotificationsAnswer | null>('calendarNotifications', 'getMine', NO_INPUT, { retry: false, staleTimeMs: STALE_MS })
  const { mutateAsync } = useCapMutation<CalendarNotificationsPatch, CalendarNotificationsAnswer>('calendarNotifications', 'setMine')
  const [confirmed, setConfirmed] = useState<CalendarNotificationsAnswer | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [openCalendarId, setOpenCalendarId] = useState<string | null>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const waiting = useRef(0)
  /** What `confirmed` holds, readable by a change whose turn comes before the next render. */
  const newest = useRef<CalendarNotificationsAnswer | null>(null)
  /** Counts the starts and the ends of changes: a read that saw it move may be older than a change. */
  const changes = useRef(0)
  const readBegunAt = useRef(0)
  const firstReadOver = useRef(false)
  const { data, isError, isFetching, refetch } = query

  const accept = useCallback((answer: CalendarNotificationsAnswer): void => {
    newest.current = answer
    setConfirmed(answer)
  }, [])

  // Looks at every read as it ends, not at a change of `data`: a read that says what an earlier one said keeps the same
  // object, and what is held may have moved on since. One that a change overtook is dropped, the change's answer is newer.
  useEffect(() => {
    if (isFetching) readBegunAt.current = changes.current
    else if (data !== undefined || isError) firstReadOver.current = true
    if (data === undefined || data === null || isError) return
    if (newest.current === null || (!isFetching && readBegunAt.current === changes.current)) accept(data)
  }, [data, isError, isFetching, accept])

  const save = useCallback(
    (change: NotifyChange): Promise<boolean> => {
      waiting.current += 1
      changes.current += 1
      setSaving(true)
      const settle = (): void => {
        changes.current += 1
        waiting.current -= 1
        if (waiting.current === 0) setSaving(false)
      }
      const sent = queue.current.then(async () => {
        try {
          const patch = newest.current === null ? null : change(newest.current)
          if (patch !== null) {
            accept(await mutateAsync(patch))
            setSaveFailed(false)
          }
          settle()
          return true
        } catch {
          setSaveFailed(true)
          settle()
          // Whether the hub took the change is not known: ask it, so the page and the next change start from what it holds.
          const held = answerOfRefetch(await refetch())
          if (held !== null) accept(held)
          return false
        }
      })
      queue.current = sent.catch(() => false)
      return sent
    },
    [accept, mutateAsync, refetch],
  )
  const retry = useCallback(() => void refetch(), [refetch])
  const refresh = useCallback(() => {
    if (firstReadOver.current) void refetch()
  }, [refetch])

  const absent = isError ? isUnknownProcedure(query.error) : data === null
  const read: NotifyRead = confirmed !== null ? 'ready' : absent ? 'absent' : isError ? 'failed' : 'pending'
  const value = useMemo<CalendarNotify>(
    () => ({ read, answer: confirmed, saving, saveFailed, save, retry, refresh, openCalendarId, openCalendar: setOpenCalendarId }),
    [read, confirmed, saving, saveFailed, save, retry, refresh, openCalendarId],
  )
  return <NotifyContext.Provider value={value}>{children}</NotifyContext.Provider>
}

export function useCalendarNotify(): CalendarNotify {
  return useContext(NotifyContext)
}

/** The same, for a page: opening it reads the hub again, the known values stay up meanwhile. */
export function useCalendarNotifyPage(): CalendarNotify {
  const notify = useCalendarNotify()
  const { refresh } = notify
  useEffect(() => refresh(), [refresh])
  return notify
}
