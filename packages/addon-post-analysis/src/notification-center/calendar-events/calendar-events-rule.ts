/**
 * NcCalendarEventsRule — scheduled "upcoming calendar events" digest.
 *
 * Same ownership model as Summaries/Timelapses: lives in the addon (not
 * `@dominevo/types`) so a field is live on the next post-analysis deploy.
 * Rides no `NcDelivery` member.
 *
 * These rules are LEAVING (planning#1452): the calendars builtin offers them through
 * `notification-source`, and nothing creates or edits one here any more. What is left is the
 * hand-over, and the sending of a rule that cannot be handed over; `nc.listCalendarEventsRules`
 * shows those with the reason and `nc.deleteCalendarEventsRule` deletes one.
 *
 * Calendar selection mirrors detection classes: `calendars` = Only,
 * `calendarsExclude` = Except, both empty = All.
 */

import {
  NcRuleTargetSchema,
  NcScheduleSchema,
  NcTargetOverridesSchema,
  StoredNcTargetOverridesSchema,
  TagIdsFieldSchema,
  TagsFieldSchema,
} from '@dominevo/types'
import { z } from 'zod'
import {
  CALENDAR_EVENTS_DEFAULT_HORIZON_DAYS,
  CALENDAR_EVENTS_MAX_HORIZON_DAYS,
  CALENDAR_EVENTS_MIN_HORIZON_DAYS,
} from './calendar-events-window.js'

const NcCalendarEventsTemplateSchema = z.object({
  title: z.string().max(500).optional(),
  body: z.string().max(4000).optional(),
})
export type NcCalendarEventsTemplate = z.infer<typeof NcCalendarEventsTemplateSchema>

const NameField = z.string().min(1).max(200)
const TargetsField = z.array(NcRuleTargetSchema).min(1)
const PriorityField = z.number().int().min(1).max(5)
const HorizonDaysField = z
  .number()
  .int()
  .min(CALENDAR_EVENTS_MIN_HORIZON_DAYS)
  .max(CALENDAR_EVENTS_MAX_HORIZON_DAYS)
const CalendarIdsField = z.array(z.string().min(1).max(200)).max(64)

export const NcCalendarEventsRuleInputSchema = z.object({
  name: NameField,
  enabled: z.boolean().default(true),
  schedule: NcScheduleSchema,
  /** Only these calendars. Empty/absent with no exclude = All. */
  calendars: CalendarIdsField.optional(),
  /** All except these. Ignored when `calendars` is non-empty. */
  calendarsExclude: CalendarIdsField.optional(),
  horizonDays: HorizonDaysField.default(CALENDAR_EVENTS_DEFAULT_HORIZON_DAYS),
  /** Deliver when the horizon holds no events? Default no. */
  deliverEmpty: z.boolean().default(false),
  targets: TargetsField,
  template: NcCalendarEventsTemplateSchema.optional(),
  priority: PriorityField.default(3),
  /** Per-target settings keyed by target id (D1032) — absent = every target follows the rule. */
  /** Operator labels (D1054) — optional and NEVER defaulted: an absent key leaves the stored tags alone; `[]` clears them. Admin-only. */
  tags: TagsFieldSchema.optional(),
  /** The ids of those tags, index-aligned with `tags` (D1089). */
  tagIds: TagIdsFieldSchema.optional(),
  targetOverrides: NcTargetOverridesSchema.optional(),
})
export type NcCalendarEventsRuleInput = z.infer<typeof NcCalendarEventsRuleInputSchema>

/**
 * Where the one-release hand-over to the calendars builtin stands (planning#1452). `frozen`: the
 * rule is being handed over, and NOBODY sends it from here, whatever happens to the hub meanwhile;
 * what was already sent is noted with it. `moved`: the calendars side has it. A moved row stays
 * for one release and is shown nowhere.
 */
const NcCalendarEventsHandoverSchema = z.object({
  state: z.enum(['frozen', 'moved']),
  at: z.number(),
  /** The end of the last schedule window this side is done with, read from the outbox too. */
  generatedAt: z.number().optional(),
  /** A window queued for some of the targets only. */
  settled: z.object({ windowEndMs: z.number(), targetIds: z.array(z.string()) }).optional(),
})
export type NcCalendarEventsHandover = z.infer<typeof NcCalendarEventsHandoverSchema>

export const NcCalendarEventsRuleSchema = NcCalendarEventsRuleInputSchema.extend({
  targetOverrides: StoredNcTargetOverridesSchema.optional(),
  id: z.string(),
  ownerUserId: z.string().optional(),
  /** Epoch-ms of the schedule window end that was last delivered. */
  generatedAt: z.number().optional(),
  handover: NcCalendarEventsHandoverSchema.optional(),
  createdBy: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type NcCalendarEventsRule = z.infer<typeof NcCalendarEventsRuleSchema>
