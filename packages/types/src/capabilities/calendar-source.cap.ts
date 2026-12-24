import { z } from 'zod'
import {
  method,
  optionalMethod,
  type CapabilityDefinition,
  type InferProvider,
} from './capability-definition.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

/**
 * `calendar-source` — collection cap exposing per-provider calendars and
 * their events. Every addon that contributes calendars (Home Assistant,
 * a future Google Calendar addon, …) registers a provider here. The hub
 * singleton `calendars` walks the collection and merges the answers.
 *
 * Mirrors `addon-pages-source`: the public listing is a different shape
 * (source-stamped ids) and lives on the aggregator.
 */

export const CalendarSourceKindSchema = z.enum(['ha', 'addon', 'imported'])
export type CalendarSourceKind = z.infer<typeof CalendarSourceKindSchema>

/** One write operation on a calendar's events. */
export const CalendarWriteOpSchema = z.enum(['create', 'update', 'delete'])
export type CalendarWriteOp = z.infer<typeof CalendarWriteOpSchema>

/**
 * Why a calendar declares no writes, so a page can say it instead of showing a bare lock:
 * - `source-read-only`: the source or the calendar itself is read-only (a shared calendar the
 *   account may only read, a schedule).
 * - `reconnect-required`: the calendar would be writable but the stored grant lacks the write
 *   scope; the account must sign out and sign in again. `detail` carries the sentence.
 */
export const CalendarWritesBlockedReasonSchema = z.enum(['source-read-only', 'reconnect-required'])
export type CalendarWritesBlockedReason = z.infer<typeof CalendarWritesBlockedReasonSchema>

export const CalendarWritesBlockedSchema = z.object({
  reason: CalendarWritesBlockedReasonSchema,
  detail: z.string().optional(),
})
export type CalendarWritesBlocked = z.infer<typeof CalendarWritesBlockedSchema>

/**
 * Why the events of a LISTED calendar cannot be read right now, so a page says it instead of
 * dropping the row (planning#1474):
 * - `sign-in-required`: the account behind the calendar needs a new sign-in.
 * - `unreachable`: the source did not answer this time; it recovers on its own.
 *
 * A reader that meets a reason it does not know reads it as `unreachable`: a newer source never
 * makes an older consumer reject the whole list.
 */
export const CalendarReadBlockedReasonSchema = z
  .enum(['sign-in-required', 'unreachable'])
  .catch('unreachable')
export type CalendarReadBlockedReason = z.infer<typeof CalendarReadBlockedReasonSchema>

export const CalendarReadBlockedSchema = z.object({
  reason: CalendarReadBlockedReasonSchema,
  /**
   * One English operator sentence. It reaches every user who may list calendars, so it never
   * carries an account address, a host name or a raw provider error; those go to the log.
   */
  detail: z.string().optional(),
})
export type CalendarReadBlocked = z.infer<typeof CalendarReadBlockedSchema>

export const CalendarInfoSchema = z.object({
  /** Provider-local id (e.g. HA `calendar.family`). The aggregator prefixes. */
  id: z.string().min(1),
  name: z.string().min(1),
  source: CalendarSourceKindSchema,
  enabled: z.boolean(),
  /**
   * The write operations the SOURCE supports on this calendar, declared per calendar. Empty means
   * read-only (a waste-collection schedule, a Google calendar under the read-only scope). A
   * non-empty list names exactly the ops the source implements for it: Home Assistant lists
   * `create` only, an imported table all three. The aggregator refuses `read-only` on an empty
   * list and `unsupported` for an op missing from it, before it calls the source.
   */
  writes: z.array(CalendarWriteOpSchema),
  /** Why `writes` is empty, when the source knows; absent for a calendar that is writable or unexplained. */
  writesBlocked: CalendarWritesBlockedSchema.optional(),
  /**
   * Present when the calendar is listed but its events cannot be read now. Absent means they can
   * be read. A blocked row keeps its id, name and `instanceId`; `enabled` stays the operator's
   * switch, and `writes` is empty. An EMPTY event list from a blocked calendar is not "no events".
   */
  readBlocked: CalendarReadBlockedSchema.optional(),
  /**
   * The `integration-instances` record that owns this calendar (the record the switch writes).
   * Every source stamps it from the record it read the calendar from, so a consumer joins on
   * it instead of rebuilding an id from form values. Optional on the wire so a source addon
   * that predates the field still lists its calendars: such a row simply has no switch.
   */
  instanceId: z.string().min(1).optional(),
  /**
   * Whether the source stores an event's `reminders` with the event. Absent = no: the hub keeps
   * the event's own reminders itself, so a form is the same for every calendar.
   */
  storesReminders: z.boolean().optional(),
})
export type CalendarInfo = z.infer<typeof CalendarInfoSchema>

/** The longest notice a reminder gives: 4 weeks. */
export const CALENDAR_REMINDER_MAX_MINUTES = 40320
/** The most reminders one event, or one person's default for a calendar, carries. */
export const CALENDAR_REMINDERS_MAX = 5

/** One reminder of a TIMED event: so many minutes before it starts. */
export const CalendarReminderSchema = z.object({
  minutesBefore: z.number().int().min(0).max(CALENDAR_REMINDER_MAX_MINUTES),
})
export type CalendarReminder = z.infer<typeof CalendarReminderSchema>

/**
 * Time contract of {@link CalendarEvent}.
 *
 * - Timed event: `startMs` / `endMs` are real instants; `endMs` is exclusive.
 * - All-day event (`allDay: true`): the event is a run of calendar DATES, not
 *   instants. `startMs` is UTC midnight of the first date and `endMs` is UTC
 *   midnight of the day AFTER the last date (RFC 5545 exclusive DTEND), so a
 *   one-day event spans exactly 24 h. Every provider produces that and no
 *   consumer may read the instants in a local timezone: use
 *   {@link calendarEventLocalSpan}. Reading UTC midnight as local time put an
 *   all-day event on the following day for any viewer ahead of UTC.
 */
export const CalendarEventSchema = z.object({
  id: z.string().min(1),
  calendarId: z.string().min(1),
  title: z.string(),
  startMs: z
    .number()
    .int()
    .describe('Timed: the instant. All-day: UTC midnight of the first date.'),
  endMs: z
    .number()
    .int()
    .describe(
      'Timed: the exclusive end instant. All-day: UTC midnight of the day AFTER the last date (exclusive).',
    ),
  allDay: z.boolean().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  /**
   * Present on an OCCURRENCE of a recurring event: the source's id of the series it belongs to.
   * Provider-local on `calendar-source`; the aggregator stamps it wherever it stamps `id`. It is
   * not part of {@link CalendarEventDraft}: an author never supplies it.
   */
  seriesId: z.string().min(1).optional(),
  /**
   * The event's OWN reminders (planning#1452), timed events only. Absent = the event says nothing
   * (or the source reports none): each person's default for the calendar applies. `[]` = the event
   * has none, on purpose: nobody is reminded. An own reminder belongs to the event, so it applies
   * to everybody who follows the calendar.
   */
  reminders: z.array(CalendarReminderSchema).max(CALENDAR_REMINDERS_MAX).optional(),
  /**
   * All-day events only: `false` = no reminder for anybody, `true` = on. Absent = on for whoever
   * follows the calendar. The reminder leaves at each person's own all-day time; the hub keeps
   * this field, a source never stores it.
   */
  allDayReminder: z.boolean().optional(),
})
export type CalendarEvent = z.infer<typeof CalendarEventSchema>

export const CalendarListEventsInputSchema = z.object({
  calendarIds: z.array(z.string().min(1)).max(64).optional(),
  startMs: z.number().int(),
  endMs: z.number().int(),
})
export type CalendarListEventsInput = z.infer<typeof CalendarListEventsInputSchema>

/**
 * A calendar whose events a checked read did NOT read completely (planning#1452). Its absence of
 * events is "unknown", never "no events": nothing may be cancelled or deleted because of it.
 */
export const CalendarUnreadSchema = z.object({
  calendarId: z.string().min(1),
  reason: CalendarReadBlockedReasonSchema,
})
export type CalendarUnread = z.infer<typeof CalendarUnreadSchema>

/**
 * The answer of a checked read: the events that were read, and every REQUESTED calendar that was
 * not read completely (the account needs a sign-in, the source did not answer, the calendar is not
 * one the source knows right now). A calendar that is neither in `unread` nor has events has none.
 */
export const CalendarListEventsCheckedResultSchema = z.object({
  events: z.array(CalendarEventSchema).readonly(),
  unread: z.array(CalendarUnreadSchema).readonly(),
})
export type CalendarListEventsCheckedResult = z.infer<typeof CalendarListEventsCheckedResultSchema>

/**
 * The fields of an event an author supplies: everything of {@link CalendarEventSchema} but the
 * ids, which the source mints. The time contract above applies unchanged (all-day events are
 * UTC-midnight dates, `endMs` exclusive).
 */
export const CalendarEventDraftSchema = CalendarEventSchema.omit({
  id: true,
  calendarId: true,
  seriesId: true,
})
export type CalendarEventDraft = z.infer<typeof CalendarEventDraftSchema>

/**
 * Why a write was refused. A refusal is an ANSWER, never a thrown error:
 * - `read-only`: the calendar declares no writes (`CalendarInfo.writes` is empty).
 * - `not-found`: no such calendar, or no such event in it.
 * - `unsupported`: the calendar's `writes` lacks THIS operation (e.g. Home Assistant has no update service).
 * - `invalid`: the event cannot be stored as given (reversed times, a span the store cannot hold).
 * - `source-unavailable`: the owning source did not answer in time or is not running.
 * - `source-failed`: the source answered with an error; `detail` carries its message.
 */
export const CalendarWriteRefusalReasonSchema = z.enum([
  'read-only',
  'not-found',
  'unsupported',
  'invalid',
  'source-unavailable',
  'source-failed',
])
export type CalendarWriteRefusalReason = z.infer<typeof CalendarWriteRefusalReasonSchema>

export const CalendarWriteResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** The event as stored (create, update); absent for a delete and when the source cannot read it back. */
    event: CalendarEventSchema.optional(),
  }),
  z.object({
    ok: z.literal(false),
    reason: CalendarWriteRefusalReasonSchema,
    /** A sentence for the log or the form; never the only carrier of the reason. */
    detail: z.string().optional(),
  }),
])
export type CalendarWriteResult = z.infer<typeof CalendarWriteResultSchema>

/**
 * `calendarId` / `eventId` are PROVIDER-LOCAL on `calendar-source` and cluster-stamped
 * (`<providerAddonId>:<localId>`) on the `calendars-edit` aggregator; the aggregator strips the stamp.
 */
export const CalendarCreateEventInputSchema = z.object({
  calendarId: z.string().min(1),
  event: CalendarEventDraftSchema,
})
export type CalendarCreateEventInput = z.infer<typeof CalendarCreateEventInputSchema>

/**
 * A draft as an UPDATE carries it: for the two reminder fields absent = leave as it is, and
 * `null` = back to the default (the event stops saying anything of its own).
 */
export const CalendarEventUpdateDraftSchema = CalendarEventDraftSchema.extend({
  reminders: z.array(CalendarReminderSchema).max(CALENDAR_REMINDERS_MAX).nullable().optional(),
  allDayReminder: z.boolean().nullable().optional(),
})
export type CalendarEventUpdateDraft = z.infer<typeof CalendarEventUpdateDraftSchema>

export const CalendarUpdateEventInputSchema = z.object({
  calendarId: z.string().min(1),
  eventId: z.string().min(1),
  event: CalendarEventUpdateDraftSchema,
})
export type CalendarUpdateEventInput = z.infer<typeof CalendarUpdateEventInputSchema>

export const CalendarDeleteEventInputSchema = z.object({
  calendarId: z.string().min(1),
  eventId: z.string().min(1),
})
export type CalendarDeleteEventInput = z.infer<typeof CalendarDeleteEventInputSchema>

/**
 * What an event carries that a plain copy into another calendar does NOT keep (planning#1501). A
 * copy keeps the title, times, description and location only; these are lost unless the source
 * moves the event itself. `private` (private or confidential visibility), `free` (shown as free,
 * not busy) and `colour` (an own colour) are reported only when the event is NOT at the default.
 */
export const CalendarMoveLossSchema = z.enum([
  'guests',
  'reminders',
  'attachments',
  'video-link',
  'private',
  'free',
  'colour',
])
export type CalendarMoveLoss = z.infer<typeof CalendarMoveLossSchema>

export const CalendarGetEventInputSchema = z.object({
  calendarId: z.string().min(1),
  eventId: z.string().min(1),
})
export type CalendarGetEventInput = z.infer<typeof CalendarGetEventInputSchema>

export const CalendarGetEventResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    event: CalendarEventSchema,
    /** The extras this event really has (never what the source merely could hold). */
    carries: z.array(CalendarMoveLossSchema),
  }),
  z.object({
    ok: z.literal(false),
    reason: CalendarWriteRefusalReasonSchema,
    detail: z.string().optional(),
  }),
])
export type CalendarGetEventResult = z.infer<typeof CalendarGetEventResultSchema>

export const CalendarSourceMoveInputSchema = z.object({
  calendarId: z.string().min(1),
  eventId: z.string().min(1),
  targetCalendarId: z.string().min(1),
})
export type CalendarSourceMoveInput = z.infer<typeof CalendarSourceMoveInputSchema>

/** The write reasons, plus `not-organizer`: the source refuses because somebody else owns the event. */
export const CalendarSourceMoveRefusalReasonSchema = z.enum([
  ...CalendarWriteRefusalReasonSchema.options,
  'not-organizer',
])
export type CalendarSourceMoveRefusalReason = z.infer<typeof CalendarSourceMoveRefusalReasonSchema>

export const CalendarSourceMoveResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** The event as it is now, in the target calendar; absent when the source cannot read it back. */
    event: CalendarEventSchema.optional(),
  }),
  z.object({
    ok: z.literal(false),
    reason: CalendarSourceMoveRefusalReasonSchema,
    detail: z.string().optional(),
  }),
])
export type CalendarSourceMoveResult = z.infer<typeof CalendarSourceMoveResultSchema>

export const calendarSourceCapability = {
  name: 'calendar-source',
  scope: 'system',
  mode: 'collection',
  internal: true,
  providerKind: 'calendar',
  methods: {
    /** List the calendars this source provides. */
    listCalendars: method(z.void(), z.array(CalendarInfoSchema).readonly(), {
      auth: 'admin',
    }),
    /** List events of this source's calendars in a time window. */
    listEvents: method(CalendarListEventsInputSchema, z.array(CalendarEventSchema).readonly(), {
      auth: 'admin',
    }),
    /**
     * `listEvents` that also says which requested calendars it could NOT read. Optional: a source
     * without it is never trusted for "this event is gone" (its absences cancel nothing).
     */
    listEventsChecked: optionalMethod(
      CalendarListEventsInputSchema,
      CalendarListEventsCheckedResultSchema,
      { auth: 'admin' },
    ),
    /**
     * Add an event to a calendar that lists `create` in its `writes`. Optional: a source that never
     * writes (waste collections) implements none of the three and lists `writes: []`.
     * Answers a typed refusal, never throws for an expected one.
     */
    createEvent: optionalMethod(CalendarCreateEventInputSchema, CalendarWriteResultSchema, {
      auth: 'admin',
      kind: 'mutation',
    }),
    /** Replace the fields of one event. `unsupported` where the source has no such operation. */
    updateEvent: optionalMethod(CalendarUpdateEventInputSchema, CalendarWriteResultSchema, {
      auth: 'admin',
      kind: 'mutation',
    }),
    /** Remove one event. `unsupported` where the source has no such operation. */
    deleteEvent: optionalMethod(CalendarDeleteEventInputSchema, CalendarWriteResultSchema, {
      auth: 'admin',
      kind: 'mutation',
    }),
    /**
     * Read ONE event back, with the extras it really carries. Optional: a source without it cannot
     * be moved from (`unsupported`).
     */
    getEvent: optionalMethod(CalendarGetEventInputSchema, CalendarGetEventResultSchema, {
      auth: 'admin',
    }),
    /**
     * Move one event (or a whole series, by the series id) to another calendar of THIS source with
     * the source's own move, which keeps everything the event carries. Answers `unsupported` for a
     * pair it has no move for (two accounts): the aggregator then copies.
     */
    moveEvent: optionalMethod(CalendarSourceMoveInputSchema, CalendarSourceMoveResultSchema, {
      auth: 'admin',
      kind: 'mutation',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.INTERNAL },
} as const satisfies CapabilityDefinition

export type ICalendarSourceProvider = InferProvider<typeof calendarSourceCapability>

/** A half-open `[startMs, endMs)` interval of local instants. */
export interface CalendarLocalSpan {
  readonly startMs: number
  readonly endMs: number
}

function localMidnightOfUtcDate(utcMidnightMs: number): number {
  const d = new Date(utcMidnightMs)
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime()
}

/**
 * The interval an event occupies on the viewer's local clock, end exclusive.
 * A timed event is returned as is; an all-day event's UTC dates are re-read as
 * local calendar dates (local midnight to local midnight, DST-safe). A
 * degenerate all-day end (`<=` start) is widened to one day.
 */
export function calendarEventLocalSpan(
  ev: Pick<CalendarEvent, 'startMs' | 'endMs' | 'allDay'>,
): CalendarLocalSpan {
  if (ev.allDay !== true) return { startMs: ev.startMs, endMs: ev.endMs }
  const startMs = localMidnightOfUtcDate(ev.startMs)
  const endMs = localMidnightOfUtcDate(ev.endMs)
  if (endMs > startMs) return { startMs, endMs }
  const start = new Date(startMs)
  return {
    startMs,
    endMs: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1).getTime(),
  }
}

/** Does the event touch the local calendar day starting at `dayStartMs`? */
export function calendarEventOnLocalDay(
  ev: Pick<CalendarEvent, 'startMs' | 'endMs' | 'allDay'>,
  dayStartMs: number,
): boolean {
  const day = new Date(dayStartMs)
  const dayEndMs = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime()
  const span = calendarEventLocalSpan(ev)
  return span.startMs < dayEndMs && span.endMs > dayStartMs
}
