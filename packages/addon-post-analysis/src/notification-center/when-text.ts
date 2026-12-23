import { ncClockText } from './clock-text.js'
import type { NcTextCatalog } from './text-catalog.js'

/**
 * Says WHEN something happened, in a sentence the notification speaks aloud:
 * `today`, `yesterday`, the weekday inside the last week, a day and a month
 * before that — in the notification language and the site's time zone (the
 * host's when none is given). Pure: the clock is a parameter.
 *
 * The calendar day is read IN THE ZONE, and days are counted between calendar
 * dates, never as `elapsed / 24 h`: a day that is 23 or 25 hours long (DST)
 * and a moment just before midnight both land on the right word.
 */

const DAY_MS = 86_400_000

/** Calendar days (UTC-numbered) and the hour of the day an instant has in the zone. */
function zonedDay(atMs: number, timeZone: string | undefined): { day: number; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    hourCycle: 'h23',
    ...(timeZone !== undefined ? { timeZone } : {}),
  }).formatToParts(new Date(atMs))
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((entry) => entry.type === type)?.value ?? Number.NaN)
  return {
    day: Date.UTC(part('year'), part('month') - 1, part('day')) / DAY_MS,
    hour: part('hour'),
  }
}

export interface NcWhenInput {
  readonly texts: NcTextCatalog
  readonly atMs: number
  readonly nowMs: number
  readonly timeZone?: string | undefined
}

/** The day alone: `today`, `yesterday`, `Saturday`, `12 December`. */
export function ncDayText(input: NcWhenInput): string {
  const { texts, atMs, nowMs, timeZone } = input
  const ago = zonedDay(nowMs, timeZone).day - zonedDay(atMs, timeZone).day
  if (ago <= 0) return texts.text({ key: 'summary.when.today' })
  if (ago === 1) return texts.text({ key: 'summary.when.yesterday' })
  const zone = timeZone !== undefined ? { timeZone } : {}
  // 2..6 days back: the weekday is unambiguous; a week back is the same weekday as today.
  if (ago < 7) {
    return new Intl.DateTimeFormat(texts.language, { weekday: 'long', ...zone }).format(
      new Date(atMs),
    )
  }
  return new Intl.DateTimeFormat(texts.language, { day: 'numeric', month: 'long', ...zone }).format(
    new Date(atMs),
  )
}

/** The day and the clock: `yesterday at 21:10`. */
export function ncWhenText(input: NcWhenInput): string {
  const { texts, atMs, timeZone } = input
  // One o'clock takes its own article in some languages ("all'01:10").
  const key = zonedDay(atMs, timeZone).hour === 1 ? 'summary.when.at.one' : 'summary.when.at'
  return texts.text({
    key,
    vars: { day: ncDayText(input), time: ncClockText(texts.language, atMs, timeZone) },
  })
}
