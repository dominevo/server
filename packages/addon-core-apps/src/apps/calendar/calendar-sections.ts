/**
 * The sections of the Calendar's bottom bar, as decisions without React (planning#1575): which sections exist for this
 * window and this hub, which one is shown, what the host's Back does, and the key the kit's bar is mounted under.
 *
 * The kit's `AppSections` keeps the active section itself and offers no way to set it later; its memory per `stateKey`
 * wins over `initial`. So the app moves the bar the way the Media app does: it mounts the bar again under a key that
 * remembers nothing yet, with the wanted section as `initial`.
 */
export type CalendarSectionId = 'calendar' | 'agenda' | 'calendars' | 'notify'

export const FIRST_SECTION: CalendarSectionId = 'calendar'

const ALL_SECTIONS: readonly CalendarSectionId[] = ['calendar', 'agenda', 'calendars', 'notify']

export interface SectionListInput {
  /** A wide window keeps the calendars in the panel beside the grid, so it has no "Calendars" section. */
  readonly wide: boolean
  /** The hub answered that it has no notification rules for the calendars: a section over nothing is not offered. */
  readonly notifyAbsent: boolean
}

export function sectionIds({ wide, notifyAbsent }: SectionListInput): readonly CalendarSectionId[] {
  return ALL_SECTIONS.filter((id) => !(id === 'calendars' && wide) && !(id === 'notify' && notifyAbsent))
}

/** The section to show: the wanted one while it exists, the first one otherwise (the window became wide on "Calendars"). */
export function shownSection(wanted: CalendarSectionId, ids: readonly CalendarSectionId[]): CalendarSectionId {
  return ids.includes(wanted) ? wanted : FIRST_SECTION
}

export function isSectionId(value: string): value is CalendarSectionId {
  return ALL_SECTIONS.some((id) => id === value)
}

export type BackStep = 'pop' | 'first' | 'leave'

export interface BackInput {
  /** A page is pushed over the sections (one calendar's reminders). */
  readonly canPop: boolean
  readonly active: CalendarSectionId
}

/** The host's Back: close the pushed page, else return to the first section, else leave the app. */
export function backStep({ canPop, active }: BackInput): BackStep {
  if (canPop) return 'pop'
  return active === FIRST_SECTION ? 'leave' : 'first'
}

/** The first mount resumes the section the person last used; every later request gets a key that remembers nothing. */
export const RESUME_STATE_KEY = 'calendar'

export function sectionsStateKey(request: number): string {
  return request === 0 ? RESUME_STATE_KEY : `${RESUME_STATE_KEY}-request-${request}`
}
