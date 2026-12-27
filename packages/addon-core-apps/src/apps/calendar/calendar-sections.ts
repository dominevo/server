/**
 * The sections of the Calendar's bottom bar, as decisions without React (planning#1575): which sections exist for this
 * window and this hub, which one is shown, what the host's Back does, and the key the kit's bar is mounted under.
 *
 * The kit's `AppSections` keeps the active section itself and offers no way to set it later; its memory per `stateKey`
 * wins over `initial`. So the app moves the bar by mounting it again under a key that remembers nothing yet, with the
 * wanted section as `initial`.
 */
export type CalendarSectionId = 'calendar' | 'agenda' | 'calendars' | 'notify' | 'weather'

export const FIRST_SECTION: CalendarSectionId = 'calendar'

const ALL_SECTIONS: readonly CalendarSectionId[] = [
  'calendar',
  'agenda',
  'calendars',
  'notify',
  'weather',
]

export interface SectionListInput {
  /** A wide window keeps the calendars in the panel beside the grid, so it has no "Calendars" section. */
  readonly wide: boolean
  /** The hub answered that it has no notification rules for the calendars: a section over nothing is not offered. */
  readonly notifyAbsent: boolean
  /** This person may read the weather and the hub has it (`weather-context`). */
  readonly weatherOffered: boolean
  /** How many sections the bar of this viewer takes. Weather is the last one, so on an older viewer it is the one left out. */
  readonly max: number
}

export function sectionIds({
  wide,
  notifyAbsent,
  weatherOffered,
  max,
}: SectionListInput): readonly CalendarSectionId[] {
  return ALL_SECTIONS.filter(
    (id) =>
      !(id === 'calendars' && wide) &&
      !(id === 'notify' && notifyAbsent) &&
      !(id === 'weather' && !weatherOffered),
  ).slice(0, max)
}

/** The section to show: the wanted one while it exists, the first one otherwise (the window became wide on "Calendars"). */
export function shownSection(
  wanted: CalendarSectionId,
  ids: readonly CalendarSectionId[],
): CalendarSectionId {
  return ids.includes(wanted) ? wanted : FIRST_SECTION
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

export interface StateKeyInput {
  /** One hub and one person on this device (`calendar-sections-context`): a section never shows up for someone else. */
  readonly scope: string
  /** One evaluation of the bundle. The viewer evaluates it again at every frame mount while the kit's memory lives on. */
  readonly evaluation: string
  /** How many times the app asked for a section in this evaluation. */
  readonly request: number
}

/**
 * The key the kit's bar is mounted under. Before the app asks for anything it is the same at every evaluation, so the
 * kit restores the section the person last chose with the bar there. A request (Back, a link, the window turning wide)
 * gets a key no evaluation used before, so the kit remembers nothing under it and shows the section asked for; what the
 * app asked for is not written to the first key. So the app reopens on the last section picked in the bar BEFORE its
 * first request: a pick made after a Back is not remembered (Agenda, Back, Notifications, leave: it reopens on Agenda).
 */
export function sectionsStateKey({ scope, evaluation, request }: StateKeyInput): string {
  const resume = `calendar:${scope}`
  return request === 0 ? resume : `${resume}:${evaluation}-${request}`
}
