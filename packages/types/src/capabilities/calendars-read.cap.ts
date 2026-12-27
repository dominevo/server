import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { CalendarEntrySchema } from './calendars.cap.js'
import {
  CalendarEventSchema,
  CalendarListEventsInputSchema,
  CalendarReadBlockedReasonSchema,
} from './calendar-source.cap.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

/** The widest window one `calendars-read.listEvents` call answers: a month either side of the current one. */
export const CALENDARS_READ_MAX_RANGE_DAYS = 62

/** The error code a refused window carries at the start of its message. */
export const CALENDARS_READ_RANGE_ERROR_CODE = 'calendar-range-too-large'

/** The `calendars.view` feature id: who holds it reads every calendar on the hub. */
export const CALENDARS_VIEW_FEATURE = 'calendars.view'

/**
 * The events that were read, and what was not: a calendar by its name, or `null` for a source that
 * did not even list its calendars. An empty `events` beside an `unread` is not "no events".
 */
export const CalendarsReadCheckedResultSchema = z.object({
  events: z.array(CalendarEventSchema).readonly(),
  unread: z
    .array(z.object({ name: z.string().nullable(), reason: CalendarReadBlockedReasonSchema }))
    .readonly(),
})
export type CalendarsReadCheckedResult = z.infer<typeof CalendarsReadCheckedResultSchema>

/**
 * `calendars-read` (planning#1364) — the hub's calendars, readable by a PERSON.
 *
 * The `calendars` cap is administrator-only. This is a cap of its own with the reads a phone
 * widget and the assistant need, so that exactly these can be handed to a person's credential (a device credential
 * carries it): a capability scope reaches every method of its cap, and the aggregator's writes and
 * preferences are not a person's to hand on.
 *
 * One rule decides it: the `calendars.view` feature. A person who holds it sees every calendar on
 * the hub; one who does not sees none. It delegates to `calendars`, and bounds the window of
 * `listEvents` at {@link CALENDARS_READ_MAX_RANGE_DAYS} days.
 */
export const calendarsReadCapability = {
  name: 'calendars-read',
  scope: 'system',
  mode: 'singleton',
  role: { feature: CALENDARS_VIEW_FEATURE },
  features: [
    {
      id: CALENDARS_VIEW_FEATURE,
      app: 'viewer',
      label: { key: 'feature.calendars.view', fallback: 'Calendars' },
      description: {
        key: 'feature.calendars.view.description',
        fallback: 'Read every calendar on the hub, for example in a phone widget.',
      },
      defaultRoles: ['admin', 'viewer'],
    },
  ],
  methods: {
    /** Every calendar on the hub. */
    listCalendars: method(z.void(), z.array(CalendarEntrySchema).readonly()),
    /**
     * The events of the chosen calendars (all when `calendarIds` is absent) in a window of at most
     * 62 days. A wider, reversed, negative or non-finite window is refused: an RPC caller sees an error whose message starts with `calendar-range-too-large: `.
     */
    listEvents: method(CalendarListEventsInputSchema, z.array(CalendarEventSchema).readonly()),
    /** The events of every calendar in the window (the same limit), and which could not be read. */
    listEventsChecked: method(
      CalendarListEventsInputSchema.pick({ startMs: true, endMs: true }),
      CalendarsReadCheckedResultSchema,
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition
export type ICalendarsReadProvider = InferProvider<typeof calendarsReadCapability>
