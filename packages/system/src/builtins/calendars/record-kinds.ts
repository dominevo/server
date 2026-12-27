/**
 * Record kinds owned by calendars (phase 4).
 */
import {
  CalendarAllDayTimeSchema,
  CalendarPreferencesSchema,
  CalendarReminderSchema,
  CALENDAR_REMINDERS_MAX,
  FollowedCalendarSchema,
  MyCalendarNotificationsSchema,
  StoredRuleDeliverySchema,
  defineRecordKinds,
  type DefinedRecordKind,
  type MyCalendarNotifications,
  type RuleDelivery,
} from '@dominevo/types'
import { z } from 'zod'
import type { IsolatedRecordKinds } from '../records-isolated.js'
import { DigestRuleBodySchema, type DigestRuleBody } from './digest/digest-rule.js'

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

/**
 * A person's reminder settings as they are stored and saved: a key this version does not know is
 * kept, so an older hub does not erase what a newer one or an app stored.
 */
const _keptCalendarNotifications = MyCalendarNotificationsSchema.loose().extend({
  followed: z.record(
    z.string().min(1),
    FollowedCalendarSchema.loose().extend({
      reminders: z.array(CalendarReminderSchema.loose()).max(CALENDAR_REMINDERS_MAX),
    }),
  ),
  allDayTime: CalendarAllDayTimeSchema.loose(),
  mute: z.looseObject({ untilMs: z.number().int().nullable() }).nullable(),
})
export const KeptCalendarNotificationsSchema: z.ZodType<MyCalendarNotifications> =
  _keptCalendarNotifications

/** One person's reminder rule (planning#1452): the settings, stamped with their owner. */
export type CalendarNotifyUserBody = MyCalendarNotifications & {
  readonly ownerUserId: string
  readonly updatedAt: number
  /** Beside the settings, never in them: an app that saves the settings does not know it. */
  readonly delivery?: RuleDelivery | undefined
}
export const CalendarNotifyUserBodySchema: z.ZodType<CalendarNotifyUserBody> =
  _keptCalendarNotifications.extend({
    ownerUserId: z.string().min(1),
    updatedAt: z.number(),
    delivery: StoredRuleDeliverySchema,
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
  /**
   * When the event ends, present ONLY when the choice was saved for one event the hub knows is
   * not a series and not part of one. A row with it is removed some time after that moment; a row
   * without it (a series, or an event the hub could not tell) is never removed by age.
   */
  readonly eventEndMs?: number | undefined
  readonly updatedAt: number
}
export const CalendarReminderExceptionBodySchema: z.ZodType<CalendarReminderExceptionBody> =
  z.object({
    calendarId: z.string().min(1),
    eventId: z.string().min(1),
    reminders: z.array(CalendarReminderSchema).max(CALENDAR_REMINDERS_MAX).optional(),
    allDayReminder: z.boolean().optional(),
    eventEndMs: z.number().optional(),
    updatedAt: z.number(),
  })

export const CALENDAR_REMINDER_STATES = [
  'planned',
  'raised',
  'dropped-late',
  'skipped',
  'blocked',
  'cancelled',
] as const
export type CalendarReminderState = (typeof CALENDAR_REMINDER_STATES)[number]

/**
 * One planned reminder (planning#1452): one person, one occurrence, one offset. The row id is the
 * occurrence key the notification is raised under. Title, times and place are a frozen copy, so
 * the reminder can still be sent when its calendar does not answer at the due time.
 */
export type CalendarReminderLedgerBody = {
  readonly userId: string
  readonly calendarId: string
  readonly eventId: string
  /** The series id of a recurring event, else the event id. */
  readonly eventKey: string
  readonly occurrenceStartMs: number
  /** Absent on the all-day reminder. */
  readonly minutesBefore?: number | undefined
  readonly dueMs: number
  readonly state: CalendarReminderState
  /** Why it left `planned` without being raised, or was cancelled. */
  readonly reason?: string | undefined
  readonly title: string
  readonly startMs: number
  readonly endMs: number
  readonly allDay: boolean
  readonly location?: string | undefined
  /** Complete reads in a row that did not contain the event. */
  readonly absentReads: number
  /** While still `planned`: the destinations that already took it. The others are still owed. */
  readonly handedTo?: readonly string[] | undefined
  readonly updatedAt: number
}
export const CalendarReminderLedgerBodySchema: z.ZodType<CalendarReminderLedgerBody> = z.object({
  userId: z.string().min(1),
  calendarId: z.string().min(1),
  eventId: z.string().min(1),
  eventKey: z.string().min(1),
  occurrenceStartMs: z.number(),
  minutesBefore: z.number().int().nonnegative().optional(),
  dueMs: z.number(),
  state: z.enum(CALENDAR_REMINDER_STATES),
  reason: z.string().optional(),
  title: z.string(),
  startMs: z.number(),
  endMs: z.number(),
  allDay: z.boolean(),
  location: z.string().optional(),
  absentReads: z.number().int().nonnegative(),
  handedTo: z.array(z.string()).optional(),
  updatedAt: z.number(),
})

/** How long a reminder row outlives its due time: long enough to explain a missing reminder. */
export const CALENDAR_REMINDER_LEDGER_TTL_MS: number = 45 * 24 * 60 * 60 * 1000

const _calendarsRecordKinds = defineRecordKinds({
  'digest-rules': {
    schema: DigestRuleBodySchema,
    class: 'config',
    writeTrigger:
      'a person or an administrator saves, switches or deletes a digest through `app-rules`; the digest producer notes a window it handed over; `calendar-digest-adoption` takes over a rule of the notification centre',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'owner', fields: ['ownerUserId'] }],
    retention: {
      none: 'a row goes when its owner deletes the rule or is deleted; the deleted rows of rules taken over from the notification centre stay, a few, until that hand-over is removed',
    },
  },
  'notify-user': {
    schema: CalendarNotifyUserBodySchema,
    class: 'config',
    writeTrigger: 'a save of the `reminders` rule through `app-rules` upserts the row of its owner',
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
      none: 'the only copy of a reminder choice the calendar itself cannot store; the reminder plan removes the row of a single event once its calendar was read completely without it and its last known end is over a week ago; the row of a series, or of a calendar no plan reads, stays, a few bytes',
    },
  },
  'reminder-ledger': {
    schema: CalendarReminderLedgerBodySchema,
    class: 'ledger',
    writeTrigger:
      'the calendar reminder plan: a sync plans or cancels a row, the fire pass settles it (raised, dropped-late, skipped, blocked)',
    device: 'none',
    at: 'required',
    indexes: [{ name: 'state_due', fields: ['state', 'dueMs'] }],
    retention: { ttlMs: CALENDAR_REMINDER_LEDGER_TTL_MS, from: 'at' },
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
  readonly 'digest-rules': DefinedRecordKind<z.ZodType<DigestRuleBody>>
  readonly 'notify-user': DefinedRecordKind<z.ZodType<CalendarNotifyUserBody>>
  readonly 'reminder-exceptions': DefinedRecordKind<z.ZodType<CalendarReminderExceptionBody>>
  readonly 'reminder-ledger': DefinedRecordKind<z.ZodType<CalendarReminderLedgerBody>>
  readonly 'user-prefs': DefinedRecordKind<z.ZodType<CalendarUserPrefsBody>>
}

export const calendarsRecordKinds: CalendarsRecordKindsMap = _calendarsRecordKinds

/** Narrow kind for `records.kind()`. */
export const calendarUserPrefsRecordKind: DefinedRecordKind<z.ZodType<CalendarUserPrefsBody>> =
  _calendarsRecordKinds['user-prefs']
