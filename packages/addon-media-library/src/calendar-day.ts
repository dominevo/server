/** The days Media counts in: `YYYY-MM-DD` in the server's own time zone, as an air date is written. */

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** The day a moment falls on. */
export function dayOf(ms: number): string {
  const date = new Date(ms)
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** `day`, `count` days on. Counted on the calendar: a day the clocks change on has 23 or 25 hours. */
export function addDays(day: string, count: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number)
  return dayOf(new Date(year, month - 1, date + count, 12).getTime())
}

/** The moment `day` begins. */
export function dayStartMs(day: string): number {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number)
  return new Date(year, month - 1, date).getTime()
}
