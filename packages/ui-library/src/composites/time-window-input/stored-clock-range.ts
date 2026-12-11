/**
 * The editor boundary between two STORED clock ranges and `TimeWindowInput`'s
 * value. Neither stored shape changes: a notification schedule window
 * (`days` 0-6, `startMinute`, `endMinute`) and a recording band
 * (`days` 0-6 where an empty list means every day, `start` / `end` as `HH:MM`).
 *
 * Both directions are lossless for every stored value: the day list keeps its
 * order and its explicit seven days, equal ends stay two equal clock ends (a
 * schedule reads them as empty, a band as the whole day: the evaluators judge
 * that, the editor only carries the data), and nothing is normalised.
 *
 * The other way is partial. A value the stored shapes cannot hold (no range, a
 * sun end, a preset, an empty draft day list) answers `null`, so the caller
 * keeps the previous stored value instead of storing a guess. Use the input
 * with `clockOnly` so the operator cannot reach those values.
 */
import type { NcScheduleWindow, TimeSpec, TimeWindow, WeekdayKey } from '@dominevo/types'
import { weekdayKeyOfIndex } from '@dominevo/types'

/** The stored `HH:MM` range of a recording band (its mode, battery and triggers are not the window's). */
export interface StoredBandRange {
  readonly days: number[]
  readonly start: string
  readonly end: string
}

const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 1440
/** Display order, Monday first: what an absent day list is stored as. */
const EVERY_DAY: readonly number[] = [1, 2, 3, 4, 5, 6, 0]
const HHMM = /^(\d{2}):(\d{2})$/

function keysOf(days: readonly number[]): WeekdayKey[] {
  const keys: WeekdayKey[] = []
  for (const day of days) {
    const key = weekdayKeyOfIndex(day)
    if (key !== undefined) keys.push(key)
  }
  return keys
}

function indexOfKey(key: WeekdayKey): number {
  return keyIndex.indexOf(key)
}
const keyIndex: readonly WeekdayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

/** The stored day numbers of a value's day list; `undefined` list = every day, `[]` (a draft) = nothing storable. */
function daysOfWindow(window: TimeWindow, everyDay: readonly number[]): readonly number[] | null {
  if (window.days === undefined) return everyDay
  if (window.days.length === 0) return null
  return window.days.map(indexOfKey)
}

/** A stored minute as a clock end; 1440 (the end of the day) reads as 00:00, the only way a clock end holds it. */
function clockOfMinute(minute: number): TimeSpec {
  const wrapped = minute % MINUTES_PER_DAY
  return {
    kind: 'clock',
    hh: Math.floor(wrapped / MINUTES_PER_HOUR),
    mm: wrapped % MINUTES_PER_HOUR,
  }
}

function clockEnds(window: TimeWindow): { from: number; to: number } | null {
  const between = window.between
  if (between === undefined || between.from.kind !== 'clock' || between.to.kind !== 'clock') {
    return null
  }
  return {
    from: between.from.hh * MINUTES_PER_HOUR + between.from.mm,
    to: between.to.hh * MINUTES_PER_HOUR + between.to.mm,
  }
}

function between(from: number, to: number): NonNullable<TimeWindow['between']> {
  return { from: clockOfMinute(from), to: clockOfMinute(to) }
}

/**
 * A schedule window as the input edits it. With `sunEnds` the window's sun range (`between`), when
 * it has one, is what the input shows; otherwise the clock minutes are, and the sun range stays
 * behind them (see {@link ncWindowOfTimeWindow}).
 */
export function timeWindowOfNcWindow(
  window: NcScheduleWindow,
  options: { readonly sunEnds?: boolean } = {},
): TimeWindow {
  const range =
    options.sunEnds === true && window.between !== undefined
      ? window.between
      : between(window.startMinute, window.endMinute)
  return { days: keysOf(window.days), between: range }
}

/** Where a sun end sits on the clock when the window had no minute for it yet. */
const SUN_FALLBACK_MINUTE = { sunrise: 360, dawn: 330, sunset: 1200, dusk: 1230 } as const

function fallbackMinute(end: TimeSpec, kept: number | undefined): number | null {
  if (end.kind === 'clock') return end.hh * MINUTES_PER_HOUR + end.mm
  if (end.kind !== 'sun') return null
  if (kept !== undefined) return kept
  const at = SUN_FALLBACK_MINUTE[end.event] + end.offsetMin
  return ((at % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
}

/**
 * The stored window of an edited value; `null` when it cannot be stored (the caller keeps the
 * previous one). `previous` is the window being edited. With `sunEnds` a sun end is stored as
 * `between` beside clock minutes (the previous ones, else the event's usual time); without it the
 * previous window's `between` is carried through, so an editor that cannot show a sun range does
 * not drop it.
 */
export function ncWindowOfTimeWindow(
  window: TimeWindow,
  previous?: NcScheduleWindow,
  options: { readonly sunEnds?: boolean } = {},
): NcScheduleWindow | null {
  const days = daysOfWindow(window, EVERY_DAY)
  const range = window.between
  if (days === null || window.preset !== undefined || range === undefined) return null
  const sunEnds = options.sunEnds === true
  if (!(sunEnds && (range.from.kind === 'sun' || range.to.kind === 'sun'))) {
    const ends = clockEnds(window)
    if (ends === null) return null
    const carried = sunEnds ? undefined : previous?.between
    return {
      days: [...days],
      startMinute: ends.from,
      // 00:00 as an END is the end of the day (the schedule reads equal ends as empty, so 00:00-00:00 would be nothing).
      endMinute: ends.to === 0 ? MINUTES_PER_DAY : ends.to,
      ...(carried !== undefined ? { between: carried } : {}),
    }
  }
  const startMinute = fallbackMinute(range.from, previous?.startMinute)
  const endMinute = fallbackMinute(range.to, previous?.endMinute)
  if (startMinute === null || endMinute === null) return null
  return { days: [...days], startMinute, endMinute, between: range }
}

function minuteOfHhmm(text: string): number | null {
  const match = HHMM.exec(text)
  if (match === null) return null
  return Number(match[1]) * MINUTES_PER_HOUR + Number(match[2])
}

function hhmmOfMinute(minute: number): string {
  const hh = String(Math.floor(minute / MINUTES_PER_HOUR)).padStart(2, '0')
  const mm = String(minute % MINUTES_PER_HOUR).padStart(2, '0')
  return `${hh}:${mm}`
}

/** An empty band day list (every day) is an absent value day list. */
export function timeWindowOfBand(band: StoredBandRange): TimeWindow {
  const from = minuteOfHhmm(band.start) ?? 0
  const to = minuteOfHhmm(band.end) ?? 0
  return {
    ...(band.days.length === 0 ? {} : { days: keysOf(band.days) }),
    between: between(from, to),
  }
}

export function bandOfTimeWindow(window: TimeWindow): StoredBandRange | null {
  const ends = clockEnds(window)
  const days = daysOfWindow(window, [])
  if (ends === null || days === null || window.preset !== undefined) return null
  return { days: [...days], start: hhmmOfMinute(ends.from), end: hhmmOfMinute(ends.to) }
}
