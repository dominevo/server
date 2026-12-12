/**
 * NcDeviceReportRule — a scheduled report of ONE device over a window of the
 * last N hours (planning#1138). The first preset is the energy summary of an
 * `energy-system` device; the rule names its `cap` and `preset` so a later
 * preset is a new value, not a new rule kind.
 *
 * Same ownership model as the calendar-events digest: lives in the addon (not
 * `@dominevo/types`) so a field is live on the next post-analysis deploy, rides
 * no `NcDelivery` member, and reaches the operator through the
 * `nc.*DeviceReportRule*` bridge actions.
 */

import {
  NcRuleTargetSchema,
  NcScheduleSchema,
  NcTargetOverridesSchema,
  TagIdsFieldSchema,
  TagsFieldSchema,
} from '@dominevo/types'
import { z } from 'zod'

/** The shortest and longest window a report may look back over (31 days). */
export const DEVICE_REPORT_MIN_WINDOW_HOURS = 1
export const DEVICE_REPORT_MAX_WINDOW_HOURS = 744
export const DEVICE_REPORT_DEFAULT_WINDOW_HOURS = 24

/** The one capability a report reads in v1. */
export const DEVICE_REPORT_ENERGY_CAP = 'energy-system'
/** The one preset v1 ships. */
export const DEVICE_REPORT_ENERGY_PRESET = 'energy-summary'

const NcDeviceReportTemplateSchema = z.object({
  title: z.string().max(500).optional(),
  body: z.string().max(4000).optional(),
})
export type NcDeviceReportTemplate = z.infer<typeof NcDeviceReportTemplateSchema>

const NameField = z.string().min(1).max(200)
const TargetsField = z.array(NcRuleTargetSchema).min(1)
const PriorityField = z.number().int().min(1).max(5)
const DeviceIdField = z.number().int().positive()
const WindowHoursField = z
  .number()
  .int()
  .min(DEVICE_REPORT_MIN_WINDOW_HOURS)
  .max(DEVICE_REPORT_MAX_WINDOW_HOURS)

export const NcDeviceReportRuleInputSchema = z.object({
  name: NameField,
  enabled: z.boolean().default(true),
  schedule: NcScheduleSchema,
  /** The ONE device the report is about. */
  deviceId: DeviceIdField,
  cap: z.literal(DEVICE_REPORT_ENERGY_CAP).default(DEVICE_REPORT_ENERGY_CAP),
  preset: z.literal(DEVICE_REPORT_ENERGY_PRESET).default(DEVICE_REPORT_ENERGY_PRESET),
  /** How far back the window reaches from the closed schedule window's end. */
  windowHours: WindowHoursField.default(DEVICE_REPORT_DEFAULT_WINDOW_HOURS),
  targets: TargetsField,
  template: NcDeviceReportTemplateSchema.optional(),
  /**
   * Attach the infographic (a PNG of the figures) to the notification. Default on:
   * the energy summary is the only preset and a picture is its point. A render that
   * fails still delivers the text (D391).
   */
  attachChart: z.boolean().default(true),
  priority: PriorityField.default(3),
  /** Operator labels (D1054) — optional and NEVER defaulted: an absent key leaves the stored tags alone; `[]` clears them. Admin-only. */
  tags: TagsFieldSchema.optional(),
  /** The ids of those tags, index-aligned with `tags` (D1089). */
  tagIds: TagIdsFieldSchema.optional(),
  /** Per-target settings keyed by target id (D1032) — absent = every target follows the rule. */
  targetOverrides: NcTargetOverridesSchema.optional(),
})
export type NcDeviceReportRuleInput = z.infer<typeof NcDeviceReportRuleInputSchema>

/** `cap` and `preset` are fixed at creation: a different preset is a different rule. */
export const NcDeviceReportRulePatchSchema = z.object({
  name: NameField.optional(),
  enabled: z.boolean().optional(),
  schedule: NcScheduleSchema.optional(),
  deviceId: DeviceIdField.optional(),
  windowHours: WindowHoursField.optional(),
  targets: TargetsField.optional(),
  template: NcDeviceReportTemplateSchema.nullable().optional(),
  attachChart: z.boolean().optional(),
  priority: PriorityField.optional(),
  /** Absent = keep the stored tags; `[]` clears them (D1054). Never defaulted. */
  tags: TagsFieldSchema.optional(),
  /** The ids of those tags, index-aligned with `tags` (D1089). */
  tagIds: TagIdsFieldSchema.optional(),
  targetOverrides: NcTargetOverridesSchema.optional(),
})
export type NcDeviceReportRulePatch = z.infer<typeof NcDeviceReportRulePatchSchema>

export const NcDeviceReportRuleSchema = NcDeviceReportRuleInputSchema.extend({
  id: z.string(),
  ownerUserId: z.string().optional(),
  /** Epoch-ms of the schedule window end that was last delivered. */
  generatedAt: z.number().optional(),
  createdBy: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type NcDeviceReportRule = z.infer<typeof NcDeviceReportRuleSchema>
