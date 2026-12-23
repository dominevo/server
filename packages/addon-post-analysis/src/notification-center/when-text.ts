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

/** How a day is worded decides the little words around it ("da" / "dal" / "dall'", "on"). */
type NcDayKind = 'plain' | 'weekday' | 'date' | 'date.elided'

interface NcDayParts {
  readonly kind: NcDayKind
  readonly text: string
}

/** Italian elides the article before the 8th and the 11th: "dall'8 dicembre", "l'11 dicembre". */
function elidesDay(language: string, atMs: number, timeZone: string | undefined): boolean {
  if (language !== 'it') return false
  const day = new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    ...(timeZone !== undefined ? { timeZone } : {}),
  }).format(new Date(atMs))
  return day === '8' || day === '11'
}

/** English writes the day before the month here ("12 December"), like the Italian date. */
function dateLocaleOf(language: string): string {
  return language === 'en' ? 'en-GB' : language
}

function dayParts(input: NcWhenInput): NcDayParts {
  const { texts, atMs, nowMs, timeZone } = input
  const ago = zonedDay(nowMs, timeZone).day - zonedDay(atMs, timeZone).day
  if (ago <= 0) return { kind: 'plain', text: texts.text({ key: 'summary.when.today' }) }
  if (ago === 1) return { kind: 'plain', text: texts.text({ key: 'summary.when.yesterday' }) }
  const zone = timeZone !== undefined ? { timeZone } : {}
  // 2..6 days back: the weekday is unambiguous; a week back is the same weekday as today.
  if (ago < 7) {
    return {
      kind: 'weekday',
      text: new Intl.DateTimeFormat(texts.language, { weekday: 'long', ...zone }).format(
        new Date(atMs),
      ),
    }
  }
  return {
    kind: elidesDay(texts.language, atMs, timeZone) ? 'date.elided' : 'date',
    text: new Intl.DateTimeFormat(dateLocaleOf(texts.language), {
      day: 'numeric',
      month: 'long',
      ...zone,
    }).format(new Date(atMs)),
  }
}

/** The day alone: `today`, `yesterday`, `Saturday`, `12 December`. */
export function ncDayText(input: NcWhenInput): string {
  return dayParts(input).text
}

/**
 * The day with the words it needs after "on": `yesterday`, `on Saturday`,
 * `on 12 December` (Italian: `ieri`, `sabato`, `il 12 dicembre`, `l'8 dicembre`).
 */
export function ncOnDayText(input: NcWhenInput): string {
  const { kind, text } = dayParts(input)
  return input.texts.text({ key: `summary.when.on.${kind}`, vars: { day: text } })
}

/**
 * "Since" a moment, with the preposition that goes with the day and the clock:
 * `since yesterday at 21:10` (Italian: `da ieri alle 21:10`, `dal 12 dicembre
 * alle 21:10`, `dall'8 dicembre all'01:10`).
 */
export function ncSinceText(input: NcWhenInput): string {
  const { texts, atMs, timeZone } = input
  const { kind, text } = dayParts(input)
  // The weekday takes the same words as today and yesterday.
  const form = kind === 'weekday' ? 'plain' : kind
  // One o'clock takes its own article in some languages ("all'01:10").
  const one = zonedDay(atMs, timeZone).hour === 1 ? '.one' : ''
  return texts.text({
    key: `summary.when.since.${form}${one}`,
    vars: { day: text, time: ncClockText(texts.language, atMs, timeZone) },
  })
}
