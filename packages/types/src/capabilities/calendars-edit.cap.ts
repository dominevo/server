import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import {
  CalendarEventDraftSchema,
  CalendarEventSchema,
  CalendarMoveLossSchema,
  CalendarWriteRefusalReasonSchema,
  CalendarCreateEventInputSchema,
  CalendarDeleteEventInputSchema,
  CalendarUpdateEventInputSchema,
  CalendarWriteResultSchema,
} from './calendar-source.cap.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

/** The `calendars.edit` feature id: who holds it creates, changes and deletes calendar events. */
export const CALENDARS_EDIT_FEATURE = 'calendars.edit'

/**
 * Move one event to another calendar (planning#1501). Ids are the aggregator's. A series moves
 * only as a whole (`scope: 'series'`); ONE occurrence never moves alone.
 */
export const CalendarMoveEventInputSchema = z.object({
  calendarId: z.string().min(1),
  eventId: z.string().min(1),
  targetCalendarId: z.string().min(1),
  /** `'series'` moves the whole series an occurrence belongs to; absent on a single event. */
  scope: z.literal('series').optional(),
  /** Field changes to apply with the move (not allowed with `scope: 'series'`). */
  event: CalendarEventDraftSchema.optional(),
  /** The losses the person accepted; a loss not listed here is asked first (`would-lose`). */
  accept: z.array(CalendarMoveLossSchema).optional(),
})
export type CalendarMoveEventInput = z.infer<typeof CalendarMoveEventInputSchema>

/** The write reasons, plus the four a move adds. */
export const CalendarMoveRefusalReasonSchema = z.enum([
  ...CalendarWriteRefusalReasonSchema.options,
  'recurring',
  'series-not-movable',
  'not-organizer',
  'would-lose',
])
export type CalendarMoveRefusalReason = z.infer<typeof CalendarMoveRefusalReasonSchema>

/**
 * A step of a move that did NOT complete after the main one did. `outcomeUnknown` is set when the
 * call was sent and timed out or threw: the thing may or may not have happened.
 */
export const CalendarMoveFollowUpSchema = z.object({
  reason: CalendarWriteRefusalReasonSchema,
  detail: z.string().optional(),
  outcomeUnknown: z.literal(true).optional(),
})
export type CalendarMoveFollowUp = z.infer<typeof CalendarMoveFollowUpSchema>

export const CalendarMoveResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** The event in the target (new id and calendar), whenever the new id is known. */
    event: CalendarEventSchema.optional(),
    /** Created in the target but not deleted in the source: it is (or may be) in both. */
    leftInSource: CalendarMoveFollowUpSchema.optional(),
    /** The source's own move worked; the field changes after it did not. */
    changesNotSaved: CalendarMoveFollowUpSchema.optional(),
  }),
  z.object({
    ok: z.literal(false),
    reason: CalendarMoveRefusalReasonSchema,
    detail: z.string().optional(),
    /** With `would-lose`: what the target cannot keep and `accept` did not list. NOTHING was written. */
    losses: z.array(CalendarMoveLossSchema).optional(),
    /** A write was sent and its result is not known (timeout or thrown failure). */
    outcomeUnknown: z.literal(true).optional(),
  }),
])
export type CalendarMoveResult = z.infer<typeof CalendarMoveResultSchema>

/**
 * `calendars-edit` (planning#1393) — the write path of the hub's calendars, for a PERSON.
 *
 * Reads stay on `calendars-read` (`calendars.view`, every role). This is a cap of its own so a
 * credential that carries the read cap (a phone widget) never reaches a write: a capability scope
 * reaches every method of its cap. One rule decides it: the `calendars.edit` feature, which no role
 * holds by default; an administrator grants it per person.
 *
 * Ids are the aggregator's (`<providerAddonId>:<localId>`, as `calendars-read` lists them). Each
 * call is routed to the calendar's OWNING `calendar-source` provider; the hub keeps no copy. An
 * expected refusal (the calendar lists no writes, the source cannot update, an unknown
 * calendar) is an ANSWER with a typed `reason`, never a thrown error.
 */
export const calendarsEditCapability = {
  name: 'calendars-edit',
  scope: 'system',
  mode: 'singleton',
  role: { feature: CALENDARS_EDIT_FEATURE },
  features: [
    {
      id: CALENDARS_EDIT_FEATURE,
      app: 'viewer',
      label: { key: 'feature.calendars.edit', fallback: 'Edit calendars' },
      description: {
        key: 'feature.calendars.edit.description',
        fallback: 'Create, change and delete events on the hub calendars that accept edits.',
      },
      defaultRoles: [],
    },
  ],
  methods: {
    /** Add an event to a calendar whose `writes` lists `create`. */
    createEvent: method(CalendarCreateEventInputSchema, CalendarWriteResultSchema, {
      kind: 'mutation',
    }),
    /** Replace the fields of one event. */
    updateEvent: method(CalendarUpdateEventInputSchema, CalendarWriteResultSchema, {
      kind: 'mutation',
    }),
    /** Delete one event. */
    deleteEvent: method(CalendarDeleteEventInputSchema, CalendarWriteResultSchema, {
      kind: 'mutation',
    }),
    /**
     * Move one event to another calendar: the source's own move when both calendars are of one
     * source that has it, else a copy into the target and then a delete in the source. It removes
     * the event from the source, so it needs the `delete` access level (one value per method).
     */
    moveEvent: method(CalendarMoveEventInputSchema, CalendarMoveResultSchema, {
      kind: 'mutation',
      access: 'delete',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition
export type ICalendarsEditProvider = InferProvider<typeof calendarsEditCapability>
