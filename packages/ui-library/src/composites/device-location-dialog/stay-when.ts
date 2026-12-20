/**
 * How the times of a stay read in the location dialog: the friendly day the events of the app use
 * ("Today", "Yesterday", else "12 Dec") followed by the clock times, "Yesterday 22:10 – 07:40".
 * Pure: the caller passes the locale and the words, so a spec pins every case.
 */
import type { Stay } from '@dominevo/types'

/** The words a stay's time range needs that are not a date or a clock time. */
export interface StayWhenPhrases {
  /** A stay still going: "Since Today 08:10". */
  readonly since: (when: string) => string
  /** A stay that began before the window the list reads: "Until Yesterday 17:00". */
  readonly until: (when: string) => string
  /** A stay that began before the window and has not ended: it fills the whole window. */
  readonly wholeWindow: string
}

/** The fields of a stay its time range reads. */
export type StayTimes = Pick<Stay, 'startMs' | 'endMs' | 'startsBeforeWindow' | 'endsAfterWindow'>

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function capitalised(text: string, locale: string): string {
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
}

/** "Today", "Yesterday", or the short date, in the locale. */
export function stayDayWord(at: number, now: number, locale: string): string {
  const day = new Date(at)
  const today = new Date(now)
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (sameDay(day, today)) return capitalised(relative.format(0, 'day'), locale)
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (sameDay(day, yesterday)) return capitalised(relative.format(-1, 'day'), locale)
  return day.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    ...(day.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  })
}

function clock(at: number, locale: string): string {
  return new Date(at).toLocaleTimeString(locale, {
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
  })
}

/** The day and clock time of one instant: "Yesterday 22:10". */
export function stayInstant(at: number, now: number, locale: string): string {
  return `${stayDayWord(at, now, locale)} ${clock(at, locale)}`
}

/** The time range of a stay as the list prints it. */
export function formatStayWhen(
  stay: StayTimes,
  now: number,
  locale: string,
  phrases: StayWhenPhrases,
): string {
  const { startMs, endMs } = stay
  if (stay.startsBeforeWindow) {
    return endMs === null || stay.endsAfterWindow
      ? phrases.wholeWindow
      : phrases.until(stayInstant(endMs, now, locale))
  }
  if (endMs === null || stay.endsAfterWindow)
    return phrases.since(stayInstant(startMs, now, locale))
  return `${stayInstant(startMs, now, locale)} – ${clock(endMs, locale)}`
}
