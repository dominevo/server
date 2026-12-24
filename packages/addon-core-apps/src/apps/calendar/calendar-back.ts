import { backStep, FIRST_SECTION, type CalendarSectionId } from './calendar-sections.js'

/** What the host's Back handler needs from the app's navigation container. */
export interface BackTarget {
  readonly isReady: () => boolean
  readonly canGoBack: () => boolean
  readonly goBack: () => void
}

/** What the host's Back handler needs from the bottom bar. */
export interface BackSections {
  readonly active: CalendarSectionId
  readonly open: (section: CalendarSectionId) => void
}

/**
 * The host's Back: close the page pushed over the sections; else return to the first section; else (already there, or
 * the container is not ready and the first section shows) answer `false` so the host leaves the app.
 */
export function handleBack(nav: BackTarget | null, sections: BackSections): boolean {
  const canPop = nav !== null && nav.isReady() && nav.canGoBack()
  const step = backStep({ canPop, active: sections.active })
  if (step === 'leave') return false
  if (step === 'pop') nav?.goBack()
  else sections.open(FIRST_SECTION)
  return true
}
