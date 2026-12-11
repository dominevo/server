/**
 * The clock the phone schedule editor shows and reads. A stored window may end at 1440 (the end of
 * the day); an end typed as 00:00 is stored as that, so 00:00 to 00:00 is the whole day.
 */
const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 1440
const LAST_MINUTE = MINUTES_PER_DAY - 1

export function minutesToHhmm(minute: number): string {
  const wrapped = minute % MINUTES_PER_DAY
  const h = Math.floor(wrapped / MINUTES_PER_HOUR)
  const m = wrapped % MINUTES_PER_HOUR
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function minuteOfHhmm(value: string): number {
  const [h, m] = value.split(':')
  const minute = Number(h) * MINUTES_PER_HOUR + Number(m)
  return Number.isFinite(minute) ? Math.max(0, Math.min(LAST_MINUTE, minute)) : 0
}

export function startMinuteOfHhmm(value: string): number {
  return minuteOfHhmm(value)
}

/** An end typed as 00:00 is the end of the day. */
export function endMinuteOfHhmm(value: string): number {
  const minute = minuteOfHhmm(value)
  return minute === 0 ? MINUTES_PER_DAY : minute
}
