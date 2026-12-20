import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import {
  CalendarCreateEventInputSchema,
  CalendarDeleteEventInputSchema,
  CalendarUpdateEventInputSchema,
  CalendarWriteResultSchema,
} from './calendar-source.cap.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

/** The `calendars.edit` feature id: who holds it creates, changes and deletes calendar events. */
export const CALENDARS_EDIT_FEATURE = 'calendars.edit'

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
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition
export type ICalendarsEditProvider = InferProvider<typeof calendarsEditCapability>
