/**
 * calendar-day-context — the day the person is looking at, kept above the bottom bar's sections (planning#1575).
 *
 * The kit mounts only the active section, so what a section holds in its own state is gone when the person visits
 * another. The anchor day (what the view is drawn around), the selected day and the launch a landing target was applied
 * for live here instead: coming back to the Calendar shows the same day, and does not apply the same launch again.
 * A screen mounted without the provider (a spec, a preview) keeps its own.
 */
import React, { createContext, useContext, useMemo, useRef, useState } from 'react'
import { startOfDay } from './calendar-dates.js'
import type { LandingApplied } from './use-landing-target.js'

export interface CalendarDay {
  readonly anchorMs: number
  readonly selectedMs: number
  readonly setAnchorMs: (dayMs: number) => void
  readonly setSelectedMs: (dayMs: number) => void
  readonly landingApplied: LandingApplied
}

const DayContext = createContext<CalendarDay | null>(null)

function useOwnDay(): CalendarDay {
  const [anchorMs, setAnchorMs] = useState(() => startOfDay(Date.now()))
  const [selectedMs, setSelectedMs] = useState(() => startOfDay(Date.now()))
  const landingApplied = useRef<object | null>(null)
  return useMemo(() => ({ anchorMs, selectedMs, setAnchorMs, setSelectedMs, landingApplied }), [anchorMs, selectedMs])
}

export interface CalendarDayProviderProps {
  readonly children: React.ReactNode
}

export function CalendarDayProvider({ children }: CalendarDayProviderProps): React.JSX.Element {
  const day = useOwnDay()
  return <DayContext.Provider value={day}>{children}</DayContext.Provider>
}

/** The shared day when a provider is mounted above, this screen's own otherwise. */
export function useCalendarDay(): CalendarDay {
  const shared = useContext(DayContext)
  const own = useOwnDay()
  return shared ?? own
}
