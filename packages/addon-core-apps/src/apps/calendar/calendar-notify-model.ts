/**
 * calendar-notify-model — what the Notifications page prints, and the one change each of its controls sends to the hub
 * (`calendar-notify-hub`). Pure: the clock, the language and the texts are parameters.
 *
 * Nothing here is a default of the app: a calendar followed for the first time starts from the reminders the hub
 * suggests, and a change names only the field it touches (`followed` names the calendars it changes).
 */
import { addDays, startOfDay } from './calendar-dates.js'
import { clockLabel, shortDayTitle } from './calendar-format.js'
import type {
  CalendarAllDayTime,
  CalendarMute,
  CalendarNotificationDestination,
  CalendarNotificationsPatch,
  CalendarReminder,
  FollowedCalendar,
  MyCalendarNotifications,
  RemindersMax,
} from './calendar-types.js'
import type { CalendarText } from './use-calendar-text.js'

/** The hub's limit of reminders in one list; the type pins it to the contract's constant. */
export const REMINDERS_MAX: RemindersMax = 5

const HOUR_MINUTES = 60
const DAY_MINUTES = 1440
const WEEK_MINUTES = 10080
const HOUR_MS = 3_600_000
/** From this minute of the day on, a reminder the day before is "the evening before". */
const EVENING_FROM_MINUTE = 17 * HOUR_MINUTES
/** "Until tomorrow morning" ends the mute at this hour. */
const MORNING_HOUR = 8
/** The notices the "add a reminder" sheet offers, in minutes before the start. */
const OFFERED_MINUTES: readonly number[] = [0, 5, 10, 15, 30, 60, 120, DAY_MINUTES, 2 * DAY_MINUTES, WEEK_MINUTES]

/** "1 day", "2 hours", "90 minutes": the largest unit that divides the notice. */
function amountLabel(minutes: number, t: CalendarText): string {
  if (minutes % WEEK_MINUTES === 0) return t('v2.calendarApp.notify.unit.weeks', { count: minutes / WEEK_MINUTES })
  if (minutes % DAY_MINUTES === 0) return t('v2.calendarApp.notify.unit.days', { count: minutes / DAY_MINUTES })
  if (minutes % HOUR_MINUTES === 0) return t('v2.calendarApp.notify.unit.hours', { count: minutes / HOUR_MINUTES })
  return t('v2.calendarApp.notify.unit.minutes', { count: minutes })
}

/** One reminder as a row reads it: "1 day before", "At the start". */
export function reminderLabel(minutesBefore: number, t: CalendarText): string {
  if (minutesBefore <= 0) return t('v2.calendarApp.notify.reminder.atStart')
  return t('v2.calendarApp.notify.reminder.before', { amount: amountLabel(minutesBefore, t) })
}

function sortedMinutes(reminders: readonly CalendarReminder[]): number[] {
  return [...new Set(reminders.map((reminder) => reminder.minutesBefore))].sort((a, b) => b - a)
}

/** The list as it is shown: longest notice first, each notice once. */
export function sortedReminders(reminders: readonly CalendarReminder[]): CalendarReminder[] {
  return sortedMinutes(reminders).map((minutesBefore) => ({ minutesBefore }))
}

/** A list of reminders in one line, longest notice first: "1 day and 1 hour before". Empty for an empty list. */
export function remindersSummary(reminders: readonly CalendarReminder[], t: CalendarText): string {
  const all = sortedMinutes(reminders)
  const ahead = all.filter((minutes) => minutes > 0).map((minutes) => amountLabel(minutes, t))
  const atStart = all.length > ahead.length
  const last = ahead[ahead.length - 1]
  if (last === undefined) return atStart ? t('v2.calendarApp.notify.reminder.atStart') : ''
  const head = ahead.slice(0, -1).join(', ')
  const amount = head === '' ? last : t('v2.calendarApp.notify.summary.and', { head, last })
  return t(atStart ? 'v2.calendarApp.notify.summary.beforeAndStart' : 'v2.calendarApp.notify.reminder.before', { amount })
}

/** What a calendar's row says under its name. `undefined` is a calendar the person never followed. */
export function calendarSummary(followed: FollowedCalendar | undefined, t: CalendarText): string {
  if (followed === undefined || !followed.enabled) return t('v2.calendarApp.notify.calendar.off')
  if (followed.reminders.length === 0) return t('v2.calendarApp.notify.calendar.allDayOnly')
  return remindersSummary(followed.reminders, t)
}

/**
 * The change a calendar's switch sends, or `null` when it already says so. The first follow takes the hub's suggested
 * reminders; switching off keeps the list, so switching back on finds it again.
 */
export function followPatch(
  settings: MyCalendarNotifications,
  calendarId: string,
  enabled: boolean,
  suggested: readonly CalendarReminder[],
): CalendarNotificationsPatch | null {
  const current = settings.followed[calendarId]
  if ((current?.enabled ?? false) === enabled) return null
  const reminders = current === undefined ? [...suggested] : current.reminders
  return { followed: { [calendarId]: { enabled, reminders } } }
}

/** The change of a calendar's reminder list; `null` when it changes nothing, or for a calendar never followed, which has no list. */
function remindersPatch(
  settings: MyCalendarNotifications,
  calendarId: string,
  change: (reminders: readonly CalendarReminder[]) => CalendarReminder[],
): CalendarNotificationsPatch | null {
  const current = settings.followed[calendarId]
  if (current === undefined) return null
  const reminders = change(current.reminders)
  if (reminders.length === current.reminders.length) return null
  return { followed: { [calendarId]: { enabled: current.enabled, reminders } } }
}

/** One more notice in a calendar's list. */
export function addReminderPatch(settings: MyCalendarNotifications, calendarId: string, minutesBefore: number): CalendarNotificationsPatch | null {
  return remindersPatch(settings, calendarId, (reminders) => addReminder(reminders, minutesBefore))
}

/** One notice less in a calendar's list. */
export function removeReminderPatch(settings: MyCalendarNotifications, calendarId: string, minutesBefore: number): CalendarNotificationsPatch | null {
  return remindersPatch(settings, calendarId, (reminders) => removeReminder(reminders, minutesBefore))
}

/** The change of the all-day time; `null` when it is that already. */
export function allDayTimePatch(settings: MyCalendarNotifications, time: CalendarAllDayTime): CalendarNotificationsPatch | null {
  const { daysBefore, minuteOfDay } = settings.allDayTime
  return daysBefore === time.daysBefore && minuteOfDay === time.minuteOfDay ? null : { allDayTime: time }
}

/** The list with one more notice, longest first; unchanged when it is already there or the list is full. */
export function addReminder(reminders: readonly CalendarReminder[], minutesBefore: number): CalendarReminder[] {
  const present = sortedReminders(reminders)
  if (present.length >= REMINDERS_MAX) return present
  return sortedReminders([...present, { minutesBefore }])
}

export function removeReminder(reminders: readonly CalendarReminder[], minutesBefore: number): CalendarReminder[] {
  return reminders.filter((reminder) => reminder.minutesBefore !== minutesBefore)
}

/** The notices "add a reminder" offers: those not in the list yet, shortest first; none once the list is full. */
export function reminderChoices(reminders: readonly CalendarReminder[]): number[] {
  const present = sortedMinutes(reminders)
  if (present.length >= REMINDERS_MAX) return []
  return OFFERED_MINUTES.filter((minutes) => !present.includes(minutes))
}

function clockOfMinute(minuteOfDay: number, locale: string): string {
  return clockLabel(new Date(2000, 0, 1, Math.floor(minuteOfDay / HOUR_MINUTES), minuteOfDay % HOUR_MINUTES).getTime(), locale)
}

/** When the reminder of an all-day event arrives: "Evening before, 19:00". */
export function allDayTimeText(time: CalendarAllDayTime, locale: string, t: CalendarText): string {
  const vars = { time: clockOfMinute(time.minuteOfDay, locale), count: time.daysBefore }
  if (time.daysBefore === 0) return t('v2.calendarApp.notify.allDay.sameDay', vars)
  if (time.daysBefore > 1) return t('v2.calendarApp.notify.allDay.daysBefore', vars)
  return t(time.minuteOfDay >= EVENING_FROM_MINUTE ? 'v2.calendarApp.notify.allDay.eveningBefore' : 'v2.calendarApp.notify.allDay.dayBefore', vars)
}

/** Whether a mute still holds at `nowMs`: one whose time has passed is no mute. */
export function isMuted(mute: CalendarMute, nowMs: number): boolean {
  return mute !== null && (mute.untilMs === null || mute.untilMs > nowMs)
}

/** Why the person gets no event reminder at all: the master switch is off, or a mute holds. `null` = they do. */
export type ReminderPause = 'off' | 'muted' | null

export function reminderPauseOf(settings: MyCalendarNotifications, nowMs: number): ReminderPause {
  if (!settings.remindersEnabled) return 'off'
  return isMuted(settings.mute, nowMs) ? 'muted' : null
}

/** The mute as its row reads it. */
export function muteText(mute: CalendarMute, nowMs: number, locale: string, t: CalendarText): string {
  if (mute === null || !isMuted(mute, nowMs)) return t('v2.calendarApp.notify.mute.no')
  if (mute.untilMs === null) return t('v2.calendarApp.notify.mute.open')
  const clock = clockLabel(mute.untilMs, locale)
  const sameDay = startOfDay(mute.untilMs) === startOfDay(nowMs)
  return t('v2.calendarApp.notify.mute.until', { time: sameDay ? clock : `${shortDayTitle(mute.untilMs, locale)}, ${clock}` })
}

/** What the mute sheet offers. */
export type MuteChoice = 'off' | 'hour' | 'tomorrow' | 'open'

export function muteChoices(mute: CalendarMute, nowMs: number): MuteChoice[] {
  const always: MuteChoice[] = ['hour', 'tomorrow', 'open']
  return isMuted(mute, nowMs) ? ['off', ...always] : always
}

export function mutePatch(choice: MuteChoice, nowMs: number): CalendarNotificationsPatch {
  switch (choice) {
    case 'off':
      return { mute: null }
    case 'hour':
      return { mute: { untilMs: nowMs + HOUR_MS } }
    case 'tomorrow': {
      const morning = new Date(addDays(startOfDay(nowMs), 1))
      morning.setHours(MORNING_HOUR)
      return { mute: { untilMs: morning.getTime() } }
    }
    case 'open':
      return { mute: { untilMs: null } }
  }
}

/** Where reminders go, as the page shows it. Nobody chosen is nobody told. */
export interface DestinationsShown {
  /** The saved choice, whether the hub still offers each device or not. */
  readonly chosen: readonly string[]
  /** The saved devices a hub that read them all does not offer: shown as unavailable, kept until the person removes them. */
  readonly unavailable: readonly string[]
  /** The saved devices nothing is known about, because the hub could not read them all: never called unavailable. */
  readonly unread: readonly string[]
}

/** `options` is `null` while the hub could not read every device. */
export function destinationsShown(destinationIds: readonly string[], options: readonly CalendarNotificationDestination[] | null): DestinationsShown {
  return {
    chosen: destinationIds,
    unavailable: options === null ? [] : destinationIds.filter((id) => !options.some((option) => option.id === id)),
    unread: options === null ? destinationIds : [],
  }
}

/** Why reminders that are switched on still reach nobody; `all-unavailable` = the hub offers none of the chosen devices, `no-device` = there is nothing to choose from either, `none-chosen-none-listed` = none chosen, and the devices to choose from could not be read. */
export type NothingSent = 'none-chosen' | 'none-chosen-none-listed' | 'all-unavailable' | 'no-device'

/** While the devices could not all be read (`options` is `null`) a chosen one may still receive, so only "none chosen" is claimed. */
export function nothingSentOf(settings: MyCalendarNotifications, options: readonly CalendarNotificationDestination[] | null): NothingSent | null {
  if (!settings.remindersEnabled) return null
  const chosen = settings.destinationIds
  if (options === null) return chosen.length === 0 ? 'none-chosen-none-listed' : null
  if (options.some((option) => chosen.includes(option.id))) return null
  if (options.length === 0) return 'no-device'
  return chosen.length === 0 ? 'none-chosen' : 'all-unavailable'
}

/** The same choice, whatever the order it was ticked in. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id))
}

/**
 * The change the destinations sheet sends: what the person ticked and unticked since it `opened`, applied to the choice
 * the hub holds now.
 */
export function destinationsPatch(
  settings: MyCalendarNotifications,
  opened: readonly string[],
  chosen: readonly string[],
): CalendarNotificationsPatch | null {
  const held = settings.destinationIds
  const kept = held.filter((id) => chosen.includes(id) || !opened.includes(id))
  const added = chosen.filter((id) => !opened.includes(id) && !held.includes(id))
  const destinationIds = [...kept, ...added]
  return sameIds(held, destinationIds) ? null : { destinationIds }
}
