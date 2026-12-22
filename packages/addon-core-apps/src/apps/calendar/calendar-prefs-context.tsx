/**
 * calendar-prefs-context — the Calendar app's remembered choices (`calendar-prefs.ts` says what is in them),
 * shared by every screen of the app. In memory first, so a remount in the same session opens on it with no storage
 * round trip; the hub storage (`useKitHubStorage('calendar')`, key `prefs`) carries it across a restart. Unreadable
 * storage is "nothing remembered", never a throw.
 *
 * DEVICE level on purpose, for now: which calendars are hidden and which colour each wears is NOT written to the
 * hub, because the hub's per-calendar preference call (`setCalendarPreference`) exists only on the administrators'
 * `calendars` cap, not on the `calendars-read` cap a viewer holds.
 */
import { logger } from '@dominevo/viewer-kit'
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useKitHubStorage } from './kit-parts.js'
import type { CalendarPaletteSlot } from './calendar-palette.js'
import {
  CALENDAR_PREFS_DEFAULTS,
  parseCalendarPrefs,
  withHidden,
  withMonthMode,
  withSlot,
  withView,
  type CalendarPrefs,
  type MonthMode,
} from './calendar-prefs.js'
import type { CalendarView } from './calendar-types.js'

export const CALENDAR_PREFS_STORAGE_KEY = 'prefs'
const STORAGE_NAMESPACE = 'calendar'

export interface CalendarPrefsApi {
  readonly prefs: CalendarPrefs
  readonly setHidden: (calendarId: string, hidden: boolean) => void
  readonly setSlot: (calendarId: string, slot: CalendarPaletteSlot) => void
  readonly setView: (view: CalendarView) => void
  readonly setMonthMode: (mode: MonthMode) => void
}

const PrefsContext = createContext<CalendarPrefsApi | null>(null)

/** The stored document, or the defaults for anything unreadable. */
export function readStoredPrefs(raw: string | null): CalendarPrefs {
  if (raw === null) return CALENDAR_PREFS_DEFAULTS
  try {
    return parseCalendarPrefs(JSON.parse(raw))
  } catch {
    return CALENDAR_PREFS_DEFAULTS
  }
}

export function CalendarPrefsProvider({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  const storage = useKitHubStorage(STORAGE_NAMESPACE)
  const [prefs, setPrefs] = useState<CalendarPrefs>(CALENDAR_PREFS_DEFAULTS)
  const prefsRef = useRef(prefs)
  const loaded = useRef(false)
  const touched = useRef(false)
  const { ready, getItem, setItem } = storage

  useEffect(() => {
    if (!ready || loaded.current) return
    loaded.current = true
    void getItem(CALENDAR_PREFS_STORAGE_KEY).then(
      (raw) => {
        // A choice made before the stored copy arrived wins: the person already acted on what they saw.
        if (touched.current) return
        const stored = readStoredPrefs(raw)
        prefsRef.current = stored
        setPrefs(stored)
      },
      (error: unknown) => logger.warn('calendar', 'stored preferences unreadable', { error: String(error) }),
    )
  }, [ready, getItem])

  const commit = useCallback(
    (next: CalendarPrefs): void => {
      touched.current = true
      prefsRef.current = next
      setPrefs(next)
      if (!ready) return
      void setItem(CALENDAR_PREFS_STORAGE_KEY, JSON.stringify(next)).catch((error: unknown) =>
        logger.warn('calendar', 'preferences not saved', { error: String(error) }),
      )
    },
    [ready, setItem],
  )

  const api = useMemo<CalendarPrefsApi>(
    () => ({
      prefs,
      setHidden: (calendarId, hidden) => commit(withHidden(prefsRef.current, calendarId, hidden)),
      setSlot: (calendarId, slot) => commit(withSlot(prefsRef.current, calendarId, slot)),
      setView: (view) => commit(withView(prefsRef.current, view)),
      setMonthMode: (mode) => commit(withMonthMode(prefsRef.current, mode)),
    }),
    [prefs, commit],
  )
  return <PrefsContext.Provider value={api}>{children}</PrefsContext.Provider>
}

export function useCalendarPrefs(): CalendarPrefsApi {
  const api = useContext(PrefsContext)
  if (api === null) throw new Error('calendar: useCalendarPrefs outside CalendarPrefsProvider')
  return api
}
