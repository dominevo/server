/**
 * Record kinds owned by calendars (phase 4).
 */
import {
  CalendarPreferencesSchema,
  CalendarReminderSchema,
  CALENDAR_REMINDERS_MAX,
  MyCalendarNotificationsSchema,
  defineRecordKinds,
  type DefinedRecordKind,
  type MyCalendarNotifications,
} from '@dominevo/types'
import { z } from 'zod'
import type { IsolatedRecordKinds } from '../records-isolated.js'

/** The legacy collection the kind replaced; read only without records. */
export const CALENDARS_USER_PREFS_COLLECTION = 'calendars:user-prefs'

export type CalendarUserPrefsBody = {
  readonly calendars: z.infer<typeof CalendarPreferencesSchema.shape.calendars>
  readonly updatedAt: number
}
const _calendarUserPrefsBody: z.ZodType<CalendarUserPrefsBody> = z.object({
  calendars: CalendarPreferencesSchema.shape.calendars,
  updatedAt: z.number(),
})
export const CalendarUserPrefsBodySchema: z.ZodType<CalendarUserPrefsBody> = _calendarUserPrefsBody

/** One person's reminder rule (planning#1452): the settings, stamped with their owner. */
export type CalendarNotifyUserBody = MyCalendarNotifications & {
  readonly ownerUserId: string
  readonly updatedAt: number
}
export const CalendarNotifyUserBodySchema: z.ZodType<CalendarNotifyUserBody> =
  MyCalendarNotificationsSchema.extend({
    ownerUserId: z.string().min(1),
    updatedAt: z.number(),
  })

/**
 * What the hub keeps about ONE event's reminders (planning#1452): the reminders of an event in a
 * calendar that cannot store them, and whether an all-day event is reminded at all (never written
 * to a source). `eventId` is the id the choice was saved under: one event, one occurrence, or a
 * series.
 */
export type CalendarReminderExceptionBody = {
  readonly calendarId: string
  readonly eventId: string
  readonly reminders?: readonly { readonly minutesBefore: number }[] | undefined
  readonly allDayReminder?: boolean | undefined
  readonly updatedAt: number
}
export const CalendarReminderExceptionBodySchema: z.ZodType<CalendarReminderExceptionBody> =
  z.object({
    calendarId: z.string().min(1),
    eventId: z.string().min(1),
    reminders: z.array(CalendarReminderSchema).max(CALENDAR_REMINDERS_MAX).optional(),
    allDayReminder: z.boolean().optional(),
    updatedAt: z.number(),
  })

const _calendarsRecordKinds = defineRecordKinds({
  'notify-user': {
    schema: CalendarNotifyUserBodySchema,
    class: 'config',
    writeTrigger:
      '`calendar-notifications.setMine` upserts the caller row; `setFor` the row an admin names',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'owner', fields: ['ownerUserId'] }],
    retention: {
      none: 'a missing row reads as a person who follows no calendar; losing a row stops that person reminders',
    },
  },
  'reminder-exceptions': {
    schema: CalendarReminderExceptionBodySchema,
    class: 'config',
    writeTrigger:
      '`calendars-edit` create / update / move saves the reminder choice of one event; delete removes it',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'calendar', fields: ['calendarId'] }],
    retention: {
      none: 'the only copy of a reminder choice the calendar itself cannot store; a row whose event was deleted at its source stays, a few bytes',
    },
  },
  'user-prefs': {
    schema: CalendarUserPrefsBodySchema,
    class: 'config',
    writeTrigger: '`setCalendarPreference` upserts the caller user row',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'updated_at', fields: ['updatedAt'] }],
    retention: {
      none: 'a missing row reads as empty prefs (all visible, system colours)',
    },
  },
}) satisfies IsolatedRecordKinds

export type CalendarsRecordKindsMap = {
  readonly 'notify-user': DefinedRecordKind<z.ZodType<CalendarNotifyUserBody>>
  readonly 'reminder-exceptions': DefinedRecordKind<z.ZodType<CalendarReminderExceptionBody>>
  readonly 'user-prefs': DefinedRecordKind<z.ZodType<CalendarUserPrefsBody>>
}

export const calendarsRecordKinds: CalendarsRecordKindsMap = _calendarsRecordKinds

/** Narrow kind for `records.kind()`. */
export const calendarUserPrefsRecordKind: DefinedRecordKind<z.ZodType<CalendarUserPrefsBody>> =
  _calendarsRecordKinds['user-prefs']
