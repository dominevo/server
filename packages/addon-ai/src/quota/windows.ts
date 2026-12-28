/**
 * How much of a quota window is used and when it starts again. Pure: the time comes in.
 *
 * Uses are kept in slices of time, never one by one. A slice of a rolling window counts until the
 * whole of it is one period old, so the count is never lower than what was used.
 */
import type { QuotaReset, QuotaWindow } from '@dominevo/types'
import { z } from 'zod'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

const PERIOD_MS: Readonly<Record<QuotaWindow['period'], number>> = {
  minute: MINUTE_MS,
  day: DAY_MS,
  // The longest month: a shorter one would give a use back too soon.
  month: 31 * DAY_MS,
}
const SLICE_MS: Readonly<Record<QuotaWindow['period'], number>> = {
  minute: 5_000,
  day: 10 * MINUTE_MS,
  month: 6 * HOUR_MS,
}

export const QuotaSliceSchema = z.object({ start: z.number().int(), used: z.number() })
export type QuotaSlice = z.infer<typeof QuotaSliceSchema>

type FixedReset = Extract<QuotaReset, { kind: 'fixed' }>

function fixedOf({ period, reset }: QuotaWindow): FixedReset | null {
  return reset.kind === 'fixed' && period !== 'minute' ? reset : null
}

interface LocalTime {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly second: number
}

function localTimeAt(at: number, timeZone: string): LocalTime {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at)
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((one) => one.type === type)?.value ?? 0)
  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour'),
    minute: part('minute'),
    second: part('second'),
  }
}

/** The moment the clocks of `timeZone` show this day and hour; one that is skipped is the next that exists. */
function momentOf(year: number, month: number, day: number, reset: FixedReset): number {
  const wanted = Date.UTC(year, month - 1, day, reset.hour)
  const offsetAt = (at: number): number => {
    const local = localTimeAt(at, reset.timeZone)
    const shown = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
    )
    return shown - Math.floor(at / 1000) * 1000
  }
  const before = wanted - offsetAt(wanted - DAY_MS)
  const after = wanted - offsetAt(wanted + DAY_MS)
  // On the day the clocks move only one of the two offsets shows the wanted hour back.
  if (before + offsetAt(before) === wanted) return before
  return after + offsetAt(after) === wanted ? after : Math.max(before, after)
}

/** The last reset at or before `now`, and the one after it. */
function fixedTurn(
  period: QuotaWindow['period'],
  reset: FixedReset,
  now: number,
): { readonly from: number; readonly to: number } {
  const { year, month, day } = localTimeAt(now, reset.timeZone)
  // Days and months outside their range carry over, which is what `Date.UTC` does with them.
  const turn = (step: number): number =>
    period === 'month'
      ? momentOf(year, month + step, 1, reset)
      : momentOf(year, month, day + step, reset)
  const today = turn(0)
  return now >= today ? { from: today, to: turn(1) } : { from: turn(-1), to: today }
}

/** The slices that still count. */
export function liveSlices(
  window: QuotaWindow,
  slices: readonly QuotaSlice[],
  now: number,
): readonly QuotaSlice[] {
  const fixed = fixedOf(window)
  if (fixed !== null) {
    const { from } = fixedTurn(window.period, fixed, now)
    return slices.filter(({ start }) => start >= from)
  }
  const gone = now - PERIOD_MS[window.period] - SLICE_MS[window.period]
  return slices.filter(({ start }) => start > gone)
}

export function usedOf(window: QuotaWindow, slices: readonly QuotaSlice[], now: number): number {
  return liveSlices(window, slices, now).reduce((sum, { used }) => sum + used, 0)
}

/** `slices` with a use of `amount` at `at`; a negative amount gives back what was reserved then. */
export function withUse(
  window: QuotaWindow,
  slices: readonly QuotaSlice[],
  use: { readonly at: number; readonly amount: number },
): readonly QuotaSlice[] {
  const fixed = fixedOf(window)
  const size = SLICE_MS[window.period]
  const start =
    fixed !== null ? fixedTurn(window.period, fixed, use.at).from : Math.floor(use.at / size) * size
  const before = slices.find((slice) => slice.start === start)?.used ?? 0
  const used = Math.max(0, before + use.amount)
  return [...slices.filter((slice) => slice.start !== start), { start, used }]
}

/** When enough of a used-up window is free again to go under its limit. */
export function freeAgainAt(
  window: QuotaWindow,
  slices: readonly QuotaSlice[],
  now: number,
): number {
  const fixed = fixedOf(window)
  if (fixed !== null) return fixedTurn(window.period, fixed, now).to
  let left = usedOf(window, slices, now)
  const oldestFirst = [...liveSlices(window, slices, now)].sort((a, b) => a.start - b.start)
  for (const { start, used } of oldestFirst) {
    left -= used
    if (left < window.limit) return start + SLICE_MS[window.period] + PERIOD_MS[window.period]
  }
  return now
}

/** One count per window: another limit keeps what was used, anything else starts a new count. */
export function windowKey({ counts, period, reset, scope }: QuotaWindow): string {
  const when = reset.kind === 'fixed' ? `${String(reset.hour)}@${reset.timeZone}` : 'rolling'
  return [counts, period, when, scope ?? ''].join('|')
}
