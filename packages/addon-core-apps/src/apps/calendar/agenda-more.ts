/**
 * agenda-more — the Agenda past its first window of days: how far it may go, when the person is at the end of the
 * list, and what the end of the list says. Pure.
 */

/**
 * How many windows of days the Agenda reads at most: about a year ahead. Further ahead is the month's job. Each window
 * is a read of its own: the hub refuses one read over several windows.
 */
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

/** What one window's read has to say. */
export interface WindowAnswer {
  readonly answered: boolean
  readonly isError: boolean
}

export interface AgendaProgress {
  /** The windows on screen: the first ones, up to the first that has not answered. */
  readonly loaded: number
  readonly state: AgendaMoreState
}

/**
 * How far the Agenda got. `windows` are the reads in order, the first window included; only the first `requested`
 * count. A window that answered once stays on screen when a later read of it fails; a failure counts only for the
 * first window still missing.
 */
export function agendaProgress(windows: readonly WindowAnswer[], requested: number): AgendaProgress {
  const asked = windows.slice(0, requested)
  const missing = asked.findIndex((window) => !window.answered)
  if (missing === -1) return { loaded: asked.length, state: 'idle' }
  return { loaded: missing, state: asked[missing]?.isError === true ? 'failed' : 'loading' }
}

interface ListedEvent {
  readonly calendarId: string
  readonly id: string
  readonly startMs: number
}

/** The events of several windows as one list: an event two windows both answered (it spans their border) is kept once. */
export function mergeWindows<T extends ListedEvent>(lists: readonly (readonly T[])[]): readonly T[] {
  const seen = new Set<string>()
  return lists.flat().filter((event) => {
    const key = `${event.calendarId}:${event.id}:${event.startMs}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
