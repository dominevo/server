/**
 * calendar-blocked — which calendars the hub lists but cannot read, and what the app says about them (planning#1474).
 *
 * A blocked calendar stays in the list, returns no events and is never cached, so an empty answer from it is not "no
 * events". The decision is made here, once, and the screens only draw it. A reason the app does not know reads as
 * `unreachable` (a newer hub never makes an older app reject the list); `detail` is never read.
 */
import { isHidden, type CalendarPrefs } from './calendar-prefs.js'
import type { CalendarEntry } from './calendar-types.js'

export type ReadBlockedReason = 'sign-in-required' | 'unreachable'

/** What to tell: the reason to speak of and the calendars it applies to (at least one). */
export interface BlockedNotice {
  readonly reason: ReadBlockedReason
  readonly names: readonly string[]
}

/** The theme colour a notice about `reason` is drawn in: a sign-in is the warning, an unreachable source the muted tone. */
export function blockedToneKey(reason: ReadBlockedReason): 'warning' | 'foregroundMuted' {
  return reason === 'sign-in-required' ? 'warning' : 'foregroundMuted'
}

/** Why `calendar` cannot be read, or `null` when it can. Judged on the data as it arrives, whatever the hub sent. */
export function blockedReasonOf(calendar: CalendarEntry): ReadBlockedReason | null {
  const blocked: unknown = calendar.readBlocked
  if (typeof blocked !== 'object' || blocked === null) return null
  return Reflect.get(blocked, 'reason') === 'sign-in-required' ? 'sign-in-required' : 'unreachable'
}

/**
 * The notice for the calendars that are on at the hub AND shown on this device and cannot be read, or `null`. When any
 * of them needs a sign-in the notice speaks of those only; otherwise of the unreachable ones.
 */
export function blockedNotice(
  calendars: readonly CalendarEntry[],
  prefs: CalendarPrefs,
): BlockedNotice | null {
  const shown = calendars.filter(
    (calendar) => calendar.enabled && calendar.visible && !isHidden(prefs, calendar.id),
  )
  const blocked = shown.flatMap((calendar) => {
    const reason = blockedReasonOf(calendar)
    return reason === null ? [] : [{ reason, name: calendar.name }]
  })
  if (blocked.length === 0) return null
  const reason: ReadBlockedReason = blocked.some((item) => item.reason === 'sign-in-required')
    ? 'sign-in-required'
    : 'unreachable'
  return {
    reason,
    names: blocked.filter((item) => item.reason === reason).map((item) => item.name),
  }
}
