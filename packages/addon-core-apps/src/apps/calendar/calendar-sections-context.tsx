/**
 * calendar-sections-context — which section of the bottom bar is shown, known to the app (planning#1575).
 *
 * The kit's bar keeps its active section to itself. The app needs to know it (the host's Back returns to the first
 * section before it leaves) and to move it (Back, a launch target, a window that became wide on "Calendars").
 *
 * What is true is what is mounted: each section tells `noteActive` when it mounts (`CalendarSections`), so the app
 * follows the kit whatever the kit restored. Nothing here is assumed to outlive the kit's memory: the viewer evaluates
 * this bundle again at every frame mount, and then this module starts over while the kit still remembers a section.
 *
 * `open` asks for a section: the bar is mounted again under a key no evaluation used before, with that section as
 * `initial` (`sectionsStateKey`). The key also carries a mark of the hub and the person, kept in the device store the
 * host keys by both (`useKitStorage`), so a section never shows up for another person or on another hub.
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { logger, useKitStorage } from '@dominevo/viewer-kit'
import { FIRST_SECTION, sectionsStateKey, type CalendarSectionId } from './calendar-sections.js'

const STORAGE_NAMESPACE = 'calendar'
const SCOPE_KEY = 'sections-scope'

function newMark(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

interface SectionsMemory {
  readonly request: number
  /** The section the bar was last asked to mount on. */
  readonly initial: CalendarSectionId
}

const FRESH: SectionsMemory = { request: 0, initial: FIRST_SECTION }
// For the life of ONE evaluation: a provider mounted again in it keeps its key, and the kit restores the section there.
let memory: SectionsMemory = FRESH
let evaluation = newMark()

/** For specs: start over as a bundle the viewer evaluated again would. */
export function resetCalendarSections(): void {
  memory = FRESH
  evaluation = newMark()
}

/** Who changes the section. */
export type SectionMover = 'person' | 'app'

export interface CalendarSectionsState {
  /** The section that is mounted; the first one until a section said so. */
  readonly active: CalendarSectionId
  readonly initial: CalendarSectionId
  /** The key to mount the bar under; `null` until the device store answered whose bar this is. */
  readonly stateKey: string | null
  /** Show this section now. `by` says who asked: the person (a button, Back), or the app itself. */
  readonly open: (section: CalendarSectionId, by?: SectionMover) => void
  /** The person pressed this section in the bar. */
  readonly notePressed: (section: CalendarSectionId) => void
  /** How many times the person went to another section themselves. */
  readonly personMoves: number
  /** A section says it is the one mounted. */
  readonly noteActive: (section: CalendarSectionId) => void
}

const noop = (): void => undefined
const SectionsContext = createContext<CalendarSectionsState>({
  active: FIRST_SECTION,
  initial: FIRST_SECTION,
  stateKey: null,
  open: noop,
  notePressed: noop,
  personMoves: 0,
  noteActive: noop,
})

/**
 * The mark of this hub and person: made once and kept in the store the host keys by both. A store that cannot be read
 * gives a mark of this evaluation only: nothing is resumed, and nothing can show up for someone else.
 */
function useSectionsScope(): string | null {
  const storage = useKitStorage(STORAGE_NAMESPACE)
  const [scope, setScope] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    setScope(null)
    if (!storage.ready) return undefined
    const settle = (mark: string): void => {
      if (current) setScope(mark)
    }
    storage
      .getItem(SCOPE_KEY)
      .then(async (stored) => {
        if (stored !== null && stored !== '') return stored
        const made = newMark()
        await storage.setItem(SCOPE_KEY, made)
        return made
      })
      .then(settle, (error: unknown) => {
        logger.warn('calendar', 'the section is not resumed: the device store could not be read', {
          error: String(error),
        })
        settle(`unsaved-${evaluation}`)
      })
    return () => {
      current = false
    }
  }, [storage])
  return scope
}

export interface CalendarSectionsProviderProps {
  readonly children: React.ReactNode
}

export function CalendarSectionsProvider({
  children,
}: CalendarSectionsProviderProps): React.JSX.Element {
  const scope = useSectionsScope()
  const [asked, setAsked] = useState<SectionsMemory>(() => memory)
  const [active, setActive] = useState<CalendarSectionId>(() => memory.initial)
  // Read by `open` at the moment it is called: a section that just mounted has said so before the next render.
  const shown = useRef(active)
  const [personMoves, setPersonMoves] = useState(0)
  const noteActive = useCallback((section: CalendarSectionId): void => {
    shown.current = section
    setActive(section)
  }, [])
  const notePressed = useCallback((section: CalendarSectionId): void => {
    if (shown.current !== section) setPersonMoves((moves) => moves + 1)
  }, [])
  const open = useCallback((section: CalendarSectionId, by: SectionMover = 'person'): void => {
    if (shown.current === section) return
    if (by === 'person') setPersonMoves((moves) => moves + 1)
    shown.current = section
    memory = { request: memory.request + 1, initial: section }
    setAsked(memory)
    setActive(section)
  }, [])
  const stateKey =
    scope === null ? null : sectionsStateKey({ scope, evaluation, request: asked.request })
  const value = useMemo<CalendarSectionsState>(
    () => ({
      active,
      initial: asked.initial,
      stateKey,
      open,
      notePressed,
      personMoves,
      noteActive,
    }),
    [active, asked.initial, stateKey, open, notePressed, personMoves, noteActive],
  )
  return <SectionsContext.Provider value={value}>{children}</SectionsContext.Provider>
}

export function useCalendarSections(): CalendarSectionsState {
  return useContext(SectionsContext)
}
