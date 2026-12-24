/**
 * calendar-notify-context — the person's own calendar notifications (`calendarNotifications.getMine` / `setMine`), read
 * once for the whole app: the Notifications page, the page of one calendar and the event form show the same answer.
 *
 * Only what the hub confirmed is ever shown. A change is sent as a patch of the fields it touches, one at a time and in
 * the order they were made, and each answer replaces what is on screen. A change that failed leaves the confirmed values up,
 * raises `saveFailed` and reads the hub again. An answer that has not come is `pending`, never "off" or "empty"; a hub
 * without the capability answers `null`, which is `absent`.
 */
import { useCapMutation, useCapQuery } from '@dominevo/viewer-kit'
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { CalendarNotificationsAnswer, CalendarNotificationsPatch } from './calendar-types.js'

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
  /** Sends one change. Resolves `true` once the hub confirmed it. */
  readonly save: (patch: CalendarNotificationsPatch) => Promise<boolean>
  /** Reads the hub again (after a failed read). */
  readonly retry: () => void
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
  openCalendarId: null,
  openCalendar: () => undefined,
}

const NotifyContext = createContext<CalendarNotify>(ABSENT)

export function CalendarNotifyProvider({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  const query = useCapQuery<CalendarNotificationsAnswer | null>('calendarNotifications', 'getMine', NO_INPUT, { retry: false, staleTimeMs: STALE_MS })
  const { mutateAsync } = useCapMutation<CalendarNotificationsPatch, CalendarNotificationsAnswer>('calendarNotifications', 'setMine')
  const [confirmed, setConfirmed] = useState<CalendarNotificationsAnswer | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [openCalendarId, setOpenCalendarId] = useState<string | null>(null)
  // Changes go to the hub one at a time, in the order they were made: each names only its own field, so none is lost.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const waiting = useRef(0)
  const { data, refetch } = query

  // Every answer the read brings is the hub's word, newer than anything held here.
  useEffect(() => {
    if (data !== undefined && data !== null) setConfirmed(data)
  }, [data])

  const save = useCallback(
    (patch: CalendarNotificationsPatch): Promise<boolean> => {
      waiting.current += 1
      setSaving(true)
      const sent = queue.current.then(async () => {
        try {
          setConfirmed(await mutateAsync(patch))
          setSaveFailed(false)
          return true
        } catch {
          // Whether the hub took the change is not known: ask it, so the page shows what it holds.
          setSaveFailed(true)
          void refetch()
          return false
        } finally {
          waiting.current -= 1
          if (waiting.current === 0) setSaving(false)
        }
      })
      queue.current = sent
      return sent
    },
    [mutateAsync, refetch],
  )
  const retry = useCallback(() => void refetch(), [refetch])

  const read: NotifyRead = confirmed !== null ? 'ready' : query.isError ? 'failed' : data === null ? 'absent' : 'pending'
  const value = useMemo<CalendarNotify>(
    () => ({ read, answer: confirmed, saving, saveFailed, save, retry, openCalendarId, openCalendar: setOpenCalendarId }),
    [read, confirmed, saving, saveFailed, save, retry, openCalendarId],
  )
  return <NotifyContext.Provider value={value}>{children}</NotifyContext.Provider>
}

export function useCalendarNotify(): CalendarNotify {
  return useContext(NotifyContext)
}
