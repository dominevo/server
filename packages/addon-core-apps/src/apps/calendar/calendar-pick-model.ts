/**
 * calendar-pick-model — the arithmetic of the day and time picker sheet: put another day on an instant keeping its clock,
 * put another clock on it keeping its day, and list the minutes a person can choose.
 */
import { startOfDay } from './calendar-dates.js'

export const MINUTE_STEP = 5

/** `ms` moved to the day of `dayMs`, keeping its wall clock. */
export function withDayOf(ms: number, dayMs: number): number {
  const clock = new Date(ms)
  const day = new Date(dayMs)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), clock.getHours(), clock.getMinutes()).getTime()
}

/** `ms` set to `hour`:`minute` on its own day. */
export function withClockOf(ms: number, hour: number, minute: number): number {
  const day = new Date(startOfDay(ms))
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).getTime()
}

/** The minutes offered: every `MINUTE_STEP`, plus the current one when it is not on the step, so opening the picker never rounds an event. */
export function minuteChoices(current: number): readonly number[] {
  const steps = Array.from({ length: 60 / MINUTE_STEP }, (_, i) => i * MINUTE_STEP)
  return steps.includes(current) ? steps : [...steps, current].sort((a, b) => a - b)
}
