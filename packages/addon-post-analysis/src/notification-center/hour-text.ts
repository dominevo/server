/**
 * `HH:MM`, 24 hours, in a zone: the edges of a window and the times inside it.
 *
 * The zone is not decoration. A hub in a container runs on UTC while its rules run on the zone of
 * the house, and a window told in the host's own time is off by the difference. An absent or
 * unknown zone falls back to the host's, as the schedule itself does.
 */
export function hourText(atMs: number, timeZone?: string): string {
  const format = (zone?: string): string =>
    new Intl.DateTimeFormat('en-GB', {
      ...(zone === undefined ? {} : { timeZone: zone }),
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(atMs))
  try {
    return format(timeZone)
  } catch {
    return format()
  }
}

/** The day and the month in the language of the text: "9 gen", "Jan 9". */
export function dayText(language: string, atMs: number, timeZone?: string): string {
  const format = (zone?: string): string =>
    new Intl.DateTimeFormat(language, {
      ...(zone === undefined ? {} : { timeZone: zone }),
      day: 'numeric',
      month: 'short',
    }).format(new Date(atMs))
  try {
    return format(timeZone)
  } catch {
    return format()
  }
}

/** The day as `YYYY-MM-DD`, the same in every language. */
export function isoDayText(atMs: number, timeZone?: string): string {
  const format = (zone?: string): string => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      ...(zone === undefined ? {} : { timeZone: zone }),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(atMs))
    const part = (type: 'year' | 'month' | 'day'): string =>
      parts.find((own) => own.type === type)?.value ?? ''
    return `${part('year')}-${part('month')}-${part('day')}`
  }
  try {
    return format(timeZone)
  } catch {
    return format()
  }
}
