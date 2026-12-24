import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { CALENDARS_VIEW_FEATURE } from './calendars-read.cap.js'
import { CALENDAR_REMINDERS_MAX, CalendarReminderSchema } from './calendar-source.cap.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `calendar-notifications` (planning#1452) — every person's own reminder rule for the hub's
 * calendars: which calendars they follow, the default reminder of each, when an all-day event
 * reminds, a mute, and where the reminders go.
 *
 * ONE rule per person, two views of it: the Calendar app reads and writes the caller's
 * (`getMine` / `setMine`), the web admin lists and edits everybody's (`listAll` / `setFor`).
 * There is no shared recipient and no hub-wide default: a new person follows no calendar.
 *
 * Every field that has a fallback is `.optional()`, never `.default()`: a default does not run
 * on the addon path.
 *
 * Provider: the `calendars` builtin (it owns the rule, the plan of due reminders and the raise).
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

/** A notification target the person may choose as a destination. */
export const CalendarNotificationDestinationSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  kind: z.string(),
  /**
   * `false` = the target is switched off: a reminder does not use it, chosen or not. Absent = the
   * hub does not say (an older one), read as switched on.
   */
  enabled: z.boolean().optional(),
})
export type CalendarNotificationDestination = z.infer<typeof CalendarNotificationDestinationSchema>

export const CalendarNotificationsAnswerSchema = z.object({
  settings: MyCalendarNotificationsSchema,
  /**
   * Own targets for a regular person, plus one that belongs to nobody while their rule holds it; an
   * administrator is offered the others too.
   */
  destinationOptions: z.array(CalendarNotificationDestinationSchema),
  /**
   * `false` = a source of targets did not answer, so an id or an option missing from
   * `destinationOptions` may still exist: nothing may be called gone or absent. Absent = the hub
   * does not say (an older one), read as complete.
   */
  destinationsComplete: z.boolean().optional(),
  /** What a calendar followed for the first time starts with, so no app holds a default. */
  suggestedReminders: z.array(CalendarReminderSchema).max(CALENDAR_REMINDERS_MAX),
})
export type CalendarNotificationsAnswer = z.infer<typeof CalendarNotificationsAnswerSchema>

/** A change: an absent field is left as it is. */
export const CalendarNotificationsPatchSchema = z.object({
  remindersEnabled: z.boolean().optional(),
  /** Merged by calendar id; `null` removes the entry (the calendar is no longer followed). */
  followed: z.record(z.string().min(1), FollowedCalendarSchema.nullable()).optional(),
  allDayTime: CalendarAllDayTimeSchema.optional(),
  mute: z.object({ untilMs: z.number().int().nullable() }).nullable().optional(),
  destinationIds: z.array(z.string().min(1)).max(20).optional(),
})
export type CalendarNotificationsPatch = z.infer<typeof CalendarNotificationsPatchSchema>

export const CalendarNotificationsSetForInputSchema = CalendarNotificationsPatchSchema.extend({
  userId: z.string().min(1),
})
export type CalendarNotificationsSetForInput = z.infer<
  typeof CalendarNotificationsSetForInputSchema
>

/** One person's rule as the web admin lists it. */
export const CalendarNotificationsRuleSchema = z.object({
  userId: z.string().min(1),
  /** Empty when the person is no longer in the user list. */
  userName: z.string(),
  settings: MyCalendarNotificationsSchema,
})
export type CalendarNotificationsRule = z.infer<typeof CalendarNotificationsRuleSchema>

export const calendarNotificationsCapability = {
  name: 'calendar-notifications',
  scope: 'system',
  mode: 'singleton',
  role: { feature: CALENDARS_VIEW_FEATURE },
  methods: {
    /** The calling person's reminder rule, with the destinations they may choose. */
    getMine: method(z.object({}), CalendarNotificationsAnswerSchema, { caller: 'required' }),
    /** Change the calling person's reminder rule; nobody else's is touched. */
    setMine: method(CalendarNotificationsPatchSchema, CalendarNotificationsAnswerSchema, {
      kind: 'mutation',
      caller: 'required',
    }),
    /**
     * Every person's reminder rule that was ever saved, for the web admin list. Administrators
     * only: `role: 'admin'` keeps the holder of the calendar feature out of the admin tier.
     */
    listAll: method(z.object({}), z.array(CalendarNotificationsRuleSchema), {
      auth: 'admin',
      role: 'admin',
    }),
    /** Change one person's reminder rule from the web admin list. Administrators only. */
    setFor: method(CalendarNotificationsSetForInputSchema, CalendarNotificationsAnswerSchema, {
      kind: 'mutation',
      auth: 'admin',
      role: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition
export type ICalendarNotificationsProvider = InferProvider<typeof calendarNotificationsCapability>
