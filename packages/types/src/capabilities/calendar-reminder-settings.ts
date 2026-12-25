import { z } from 'zod'
import { CALENDAR_REMINDERS_MAX, CalendarReminderSchema } from './calendar-source.cap.js'

/**
 * One person's calendar reminder settings (planning#1452, D1234): which calendars they follow, the
 * default reminders of each, when an all-day event reminds, a mute, and where the reminders go.
 * The calendars keep one per person and offer it as a notification rule of the kind `reminders`
 * (`notification-source`, D1244), whose own switch is `remindersEnabled`.
 *
 * There is no shared recipient and no hub-wide default: a new person follows no calendar.
 */

/** When the reminder of an all-day event leaves, on the hub's wall clock. */
export const CalendarAllDayTimeSchema = z.object({
  /** 1 = the day before, 0 = the day itself. */
  daysBefore: z.number().int().min(0).max(7),
  /** Minute of the day, in the hub's time zone. */
  minuteOfDay: z.number().int().min(0).max(1439),
})
export type CalendarAllDayTime = z.infer<typeof CalendarAllDayTimeSchema>

/** 19:00 the evening before. */
export const DEFAULT_CALENDAR_ALL_DAY_TIME: CalendarAllDayTime = {
  daysBefore: 1,
  minuteOfDay: 1140,
}

/** The most calendars one person follows. */
export const CALENDAR_NOTIFICATIONS_FOLLOWED_MAX = 200

export const FollowedCalendarSchema = z.object({
  /** `false` keeps the entry and its reminders, and sends nothing for this calendar. */
  enabled: z.boolean(),
  /**
   * This person's default for the calendar's TIMED events. `[]` = only events that carry their
   * own reminder, and all-day events (which always remind at the person's all-day time).
   */
  reminders: z.array(CalendarReminderSchema).max(CALENDAR_REMINDERS_MAX),
})
export type FollowedCalendar = z.infer<typeof FollowedCalendarSchema>

export const MyCalendarNotificationsSchema = z.object({
  /** The master switch of EVENT reminders: `false` keeps the followed list and sends none. */
  remindersEnabled: z.boolean(),
  /** Calendar id -> choices. A calendar not listed is not followed: no reminder at all. */
  followed: z.record(z.string().min(1), FollowedCalendarSchema),
  allDayTime: CalendarAllDayTimeSchema,
  /** `null` = not muted; `{ untilMs: null }` = muted until switched back on. */
  mute: z.object({ untilMs: z.number().int().nullable() }).nullable(),
  /** Chosen notification target ids. `[]` = nobody is told, not even this person's own phones. */
  destinationIds: z.array(z.string().min(1)).max(20),
})
export type MyCalendarNotifications = z.infer<typeof MyCalendarNotificationsSchema>

/** What a person who never saved anything has. */
export function defaultCalendarNotifications(): MyCalendarNotifications {
  return {
    remindersEnabled: true,
    followed: {},
    allDayTime: { ...DEFAULT_CALENDAR_ALL_DAY_TIME },
    mute: null,
    destinationIds: [],
  }
}
