/** The parts every release notification is written with: names, a bounded body, and dates in words. */
import { comingDay, cutWithEllipsis, type Locale } from '@dominevo/types'
import { notifyCountText } from '../texts.js'

/** The most lines a body lists; the others are a number. */
export const RELEASE_LINES_MAX = 10
/** Up to this many titles are named in the title of the message. */
const NAMED_TITLES_MAX = 2
const TITLE_MAX = 80

export interface ReleaseWords {
  readonly title: string
  readonly body: string
}

export function cutTitle(text: string): string {
  return cutWithEllipsis(text, TITLE_MAX)
}

/** One or two names, else how many: `count` when the names are not what is counted. */
export function namesOrCount(
  locale: Locale,
  names: Iterable<string>,
  countKey: string,
  count?: number,
): string {
  const listed = [...names].map(cutTitle)
  return listed.length <= NAMED_TITLES_MAX
    ? new Intl.ListFormat(locale).format(listed)
    : notifyCountText(locale, countKey, count ?? listed.length)
}

/** What is left out of a body, in words; none when nothing is. */
export function moreLine(locale: Locale, left: number): readonly string[] {
  return left > 0 ? [notifyCountText(locale, 'release.more', left)] : []
}

function noonOf(day: string): Date {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number)
  return new Date(year, month - 1, date, 12)
}

/** "Wednesday, March 14"; the year too when it is not the one of `today`. */
export function longDay(locale: Locale, day: string, today = day): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(noonOf(day))
}

/** "May 9"; the year too when it is not the one of `today`. */
export function shortDay(locale: Locale, day: string, today: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(noonOf(day))
}

/** Which sentence a day needs around it: a date, today or tomorrow, or a number of days. */
export type SaidForm = 'date' | 'near' | 'inDays'

export interface SaidDay {
  readonly form: SaidForm
  readonly text: string
}

/** `day` inside a sentence: in words when it is near (planning#1740), else as `far` writes it. */
export function saidDay(
  locale: Locale,
  day: string,
  today: string,
  far: typeof shortDay = longDay,
): SaidDay {
  const near = comingDay(locale, day, today)
  if (near === null) return { form: 'date', text: far(locale, day, today) }
  return { form: near.daysAhead < 2 ? 'near' : 'inDays', text: near.text }
}

/** The day at the start of a line. */
export function dayHeading(locale: Locale, day: string, today: string): string {
  const near = comingDay(locale, day, today)
  if (near !== null) return near.heading
  const text = longDay(locale, day)
  return `${text.slice(0, 1).toLocaleUpperCase(locale)}${text.slice(1)}`
}
