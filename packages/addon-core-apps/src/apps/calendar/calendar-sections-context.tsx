/**
 * calendar-sections-context — which section of the bottom bar is shown, known to the app (planning#1575).
 *
 * The kit's bar keeps its active section to itself and reports a change through `onChange`. The app needs to know it
 * (the host's Back returns to the first section before it leaves) and to move it (Back, a launch target, a window that
 * became wide on "Calendars"). `open` asks for a section: the bar is then mounted again under a key that remembers
 * nothing, with that section as `initial` (see `calendar-sections.ts`).
 *
 * The request counter and the section are kept for the life of the bundle, not of this provider: the app screen is
 * mounted again when the person returns to it, and the kit then restores the section under the same key.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useKitLaunchParams } from '@dominevo/viewer-kit'
import { FIRST_SECTION, type CalendarSectionId } from './calendar-sections.js'

interface SectionsMemory {
  readonly request: number
  /** The section the bar was last mounted on. */
  readonly initial: CalendarSectionId
  readonly active: CalendarSectionId
}

const FRESH: SectionsMemory = { request: 0, initial: FIRST_SECTION, active: FIRST_SECTION }
let memory: SectionsMemory = FRESH

/** For specs: forget the section between cases, as a fresh bundle would. */
export function resetCalendarSections(): void {
  memory = FRESH
}

export interface CalendarSectionsState extends SectionsMemory {
  /** Show this section now. */
  readonly open: (section: CalendarSectionId) => void
  /** The bar says the person chose this section. */
  readonly noteActive: (section: CalendarSectionId) => void
}

const noop = (): void => undefined
const SectionsContext = createContext<CalendarSectionsState>({ ...FRESH, open: noop, noteActive: noop })

export interface CalendarSectionsProviderProps {
  readonly children: React.ReactNode
}

export function CalendarSectionsProvider({ children }: CalendarSectionsProviderProps): React.JSX.Element {
  const [state, setState] = useState<SectionsMemory>(() => memory)
  const keep = useCallback((next: (current: SectionsMemory) => SectionsMemory): void => {
    setState((current) => {
      memory = next(current)
      return memory
    })
  }, [])
  const open = useCallback(
    (section: CalendarSectionId): void => keep((current) => (current.active === section ? current : { request: current.request + 1, initial: section, active: section })),
    [keep],
  )
  const noteActive = useCallback((section: CalendarSectionId): void => keep((current) => (current.active === section ? current : { ...current, active: section })), [keep])

  // A launch that names a day or an event is answered by the Calendar section: show it, whatever section was left open.
  // Once per params object, as the target itself (the host hands a new object at every open).
  const params = useKitLaunchParams()
  const hasTarget = params['target'] !== undefined
  const seen = useRef<object | null>(null)
  useEffect(() => {
    if (!hasTarget || seen.current === params) return
    seen.current = params
    open(FIRST_SECTION)
  }, [params, hasTarget, open])

  const value = useMemo<CalendarSectionsState>(() => ({ ...state, open, noteActive }), [state, open, noteActive])
  return <SectionsContext.Provider value={value}>{children}</SectionsContext.Provider>
}

export function useCalendarSections(): CalendarSectionsState {
  return useContext(SectionsContext)
}
