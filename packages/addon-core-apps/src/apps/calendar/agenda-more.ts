/**
 * agenda-more — the Agenda past its first window of days: how far it may go, when the person is at the end of the
 * list, and what the end of the list says. Pure.
 */

/** How many windows of days the Agenda reads at most: about a year ahead. Further ahead is the month's job. */
export const AGENDA_MAX_WINDOWS = 6

/** How close to the end of the list, in points, counts as having reached it. */
const END_REACH = 64

export interface ScrollPosition {
  readonly offsetY: number
  readonly viewportHeight: number
  readonly contentHeight: number
}

/** Whether the end of the list is on screen. A list not measured yet has no end to reach. */
export function reachedEnd(position: ScrollPosition): boolean {
  if (position.viewportHeight <= 0 || position.contentHeight <= 0) return false
  return position.offsetY + position.viewportHeight >= position.contentHeight - END_REACH
}

/** The window count after one more, or `null` at the bound. */
export function nextAgendaWindows(windows: number): number | null {
  return windows >= AGENDA_MAX_WINDOWS ? null : windows + 1
}

export type AgendaMoreState = 'idle' | 'loading' | 'failed'

export interface AgendaMoreProgress {
  /** The windows asked for. */
  readonly requested: number
  /** The windows whose events are on screen. */
  readonly loaded: number
  /** The read of the windows asked for failed. */
  readonly isError: boolean
}

/** What the end of the list says. A failure counts only while what was asked for is not on screen. */
export function agendaMoreState(progress: AgendaMoreProgress): AgendaMoreState {
  if (progress.requested <= progress.loaded) return 'idle'
  return progress.isError ? 'failed' : 'loading'
}
