/**
 * media-notify-times — the hour of a send schedule. A send time is stored as a one-minute window that
 * ENDS at it, and a window's days are the ones it STARTS on. A schedule that is more than one hour of
 * the day is `null` here: it is kept as it is, never rewritten.
 */
const DAY_MINUTES = 1440
const HOUR_MINUTES = 60
const WEEK = 7
/** The hours a person picks from are this far apart; a finer one is set in the notification's own sheet. */
const CHOICE_STEP = 60
/** The list starts in the morning: from here to the evening it is seen without scrolling. */
const FIRST_CHOICE = 6 * HOUR_MINUTES
const PLAIN_KEYS: ReadonlySet<string> = new Set(['days', 'startMinute', 'endMinute'])

export type RawValue = Readonly<Record<string, unknown>>

interface SendWindow {
  /** The days it sends on, 0 = Sunday. */
  readonly days: readonly number[]
  /** Minute of the day. */
  readonly minute: number
}

export function isRecord(value: unknown): value is RawValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value)
const shifted = (days: readonly number[], by: number): readonly number[] =>
  days.map((day) => (day + by + WEEK) % WEEK)

function windowOf(raw: unknown): SendWindow | null {
  if (!isRecord(raw) || !Object.keys(raw).every((key) => PLAIN_KEYS.has(key))) return null
  const { days, startMinute, endMinute } = raw
  if (!Array.isArray(days) || !days.every(isNumber)) return null
  if (!isNumber(startMinute) || !isNumber(endMinute)) return null
  if ((endMinute - startMinute + DAY_MINUTES) % DAY_MINUTES !== 1) return null
  const minute = endMinute % DAY_MINUTES
  return { days: minute === 0 ? shifted(days, 1) : days, minute }
}

function windowsOf(schedule: unknown): readonly SendWindow[] | null {
  if (!isRecord(schedule) || schedule['invert'] === true || schedule['modes'] !== undefined)
    return null
  const { windows } = schedule
  if (!Array.isArray(windows) || windows.length === 0) return null
  const read = windows.map(windowOf).filter((window) => window !== null)
  return read.length === windows.length ? read : null
}

/** The one hour it sends at, as a minute of the day; `null` when it has none, several, or cannot be read. */
export function minuteOf(schedule: unknown): number | null {
  const minutes = new Set(windowsOf(schedule)?.map((window) => window.minute) ?? [])
  const [only] = minutes
  return minutes.size === 1 && only !== undefined ? only : null
}

/** The schedule at another hour, on the days it had; `null` when it cannot be read. */
export function withMinute(schedule: unknown, minute: number): RawValue | null {
  const windows = windowsOf(schedule)
  if (windows === null || !isRecord(schedule)) return null
  const sendDays = [...new Set(windows.flatMap((window) => window.days))]
  const days = [...(minute === 0 ? shifted(sendDays, -1) : sendDays)].sort((a, b) => a - b)
  return {
    ...schedule,
    windows: [{ days, startMinute: (minute + DAY_MINUTES - 1) % DAY_MINUTES, endMinute: minute }],
  }
}

/** "19:00". */
export function clockOf(minute: number): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${two(Math.floor(minute / HOUR_MINUTES))}:${two(minute % HOUR_MINUTES)}`
}

/** The hours to pick from, the one in use included when it falls between two of them. */
export function hourChoices(current: number | null): readonly number[] {
  const steps = Array.from(
    { length: DAY_MINUTES / CHOICE_STEP },
    (_, index) => (FIRST_CHOICE + index * CHOICE_STEP) % DAY_MINUTES,
  )
  const inOrder = (minute: number): number => (minute - FIRST_CHOICE + DAY_MINUTES) % DAY_MINUTES
  return current === null || steps.includes(current)
    ? steps
    : [...steps, current].sort((a, b) => inOrder(a) - inOrder(b))
}
