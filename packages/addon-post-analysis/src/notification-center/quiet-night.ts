/**
 * The hours in which a successful update makes no sound (planning#1580).
 *
 * There is no operator quiet-hours setting: loudness is the notification
 * PRIORITY, and every notifier already maps a low one to a silent delivery. So
 * the night rule is a ceiling on that priority, for good news only: a failure
 * keeps the priority its rule asked for.
 */

/** First hour of the night, hub time zone. */
export const NIGHT_START_HOUR = 22
/** First hour that is day again, hub time zone. */
export const NIGHT_END_HOUR = 7
/** The highest priority every notifier delivers without a sound. */
export const SILENT_PRIORITY = 2

/** Is `atMs` in the night of `timeZone`? An unknown zone reads the process clock. */
export function isQuietNight(atMs: number, timeZone: string | undefined): boolean {
  const hour = hourIn(atMs, timeZone)
  return hour >= NIGHT_START_HOUR || hour < NIGHT_END_HOUR
}

function hourIn(atMs: number, timeZone: string | undefined): number {
  const date = new Date(atMs)
  if (timeZone === undefined) return date.getHours()
  try {
    const text = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      hourCycle: 'h23',
      timeZone,
    }).format(date)
    return Number(text)
  } catch {
    // A zone this runtime does not know: the process clock is the honest rest.
    return date.getHours()
  }
}

/** The delivery params of a silent row: the ones that would make a sound are dropped. */
export function silentParams(
  params: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (params === undefined) return undefined
  const { priority: _priority, level: _level, sound: _sound, ...rest } = params
  return Object.keys(rest).length > 0 ? rest : undefined
}
