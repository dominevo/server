/**
 * calendar-prefs-context — the Calendar app's remembered choices (`calendar-prefs.ts` says what is in them),
 * shared by every screen of the app. In memory first, so a remount in the same session opens on it with no storage
 * round trip; this device's storage, keyed by hub (`useKitHubStorage('calendar')`, key `prefs`), carries it across a restart. Unreadable
 * storage is "nothing remembered", never a throw.
 *
 * Hub level storage: which calendars are hidden and which colour each wears is NOT written to the
 * hub, because the hub's per-calendar preference call (`setCalendarPreference`) exists only on the administrators'
 * `calendars` cap, not on the `calendars-read` cap a viewer holds.
 */
import { logger } from '@dominevo/viewer-kit'
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { KitStorage } from '@dominevo/viewer-kit'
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

type PrefsChange = (prefs: CalendarPrefs) => CalendarPrefs

/**
 * What the provider knows about the storage it reads from. `storage` is the hub's store (the kit hands a new object
 * when the hub changes); `loaded` is true once its document was read and merged; `readFailed` forbids writing over a
 * document that could not be read; `pending` are the choices made before the document arrived.
 */
interface StoreState {
  storage: KitStorage | null
  loaded: boolean
  readFailed: boolean
  pending: PrefsChange[]
  generation: number
}

export function CalendarPrefsProvider({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  const storage = useKitHubStorage(STORAGE_NAMESPACE)
  const [prefs, setPrefs] = useState<CalendarPrefs>(CALENDAR_PREFS_DEFAULTS)
  const prefsRef = useRef(prefs)
  const store = useRef<StoreState>({ storage: null, loaded: false, readFailed: false, pending: [], generation: 0 })

  const persist = useCallback((target: KitStorage, next: CalendarPrefs): void => {
    void target.setItem(CALENDAR_PREFS_STORAGE_KEY, JSON.stringify(next)).catch((error: unknown) =>
      logger.warn('calendar', 'preferences not saved', { error: String(error) }),
    )
  }, [])

  useEffect(() => {
    const state = store.current
    if (state.storage !== null && state.storage !== storage) {
      // Another hub: nothing of the previous one is shown, kept for later or written under this one.
      state.generation += 1
      state.loaded = false
      state.readFailed = false
      state.pending = []
      state.storage = null
      prefsRef.current = CALENDAR_PREFS_DEFAULTS
      setPrefs(CALENDAR_PREFS_DEFAULTS)
    }
    if (!storage.ready) return
    state.storage = storage
    const generation = ++state.generation
    const settle = (stored: CalendarPrefs, failed: boolean): void => {
      if (generation !== state.generation) return
      // The person already acted on what they saw: their choices go on top of what the hub holds.
      const queue = state.pending
      state.pending = []
      const merged = queue.reduce<CalendarPrefs>((current, change) => change(current), stored)
      state.loaded = true
      state.readFailed = failed
      prefsRef.current = merged
      setPrefs(merged)
      if (queue.length > 0 && !failed) persist(storage, merged)
    }
    void storage.getItem(CALENDAR_PREFS_STORAGE_KEY).then(
      (raw) => settle(readStoredPrefs(raw), false),
      (error: unknown) => {
        logger.warn('calendar', 'stored preferences unreadable', { error: String(error) })
        settle(prefsRef.current, true)
      },
    )
    return () => {
      state.generation += 1
    }
  }, [storage, persist])

  const commit = useCallback(
    (change: PrefsChange): void => {
      const state = store.current
      const next = change(prefsRef.current)
      prefsRef.current = next
      setPrefs(next)
      if (!state.loaded) state.pending.push(change)
      else if (state.storage !== null && !state.readFailed) persist(state.storage, next)
    },
    [persist],
  )

  const api = useMemo<CalendarPrefsApi>(
    () => ({
      prefs,
      setHidden: (calendarId, hidden) => commit((current) => withHidden(current, calendarId, hidden)),
      setSlot: (calendarId, slot) => commit((current) => withSlot(current, calendarId, slot)),
      setView: (view) => commit((current) => withView(current, view)),
      setMonthMode: (mode) => commit((current) => withMonthMode(current, mode)),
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
