/**
 * Device-report bridge narrowing + form model (planning#1138). Same ownership
 * pattern as the calendar-events digest: the schema lives in addon-post-analysis,
 * this module reads only what the admin draws and sends.
 *
 * v1 ships one preset (`energy-summary`) over one capability (`energy-system`);
 * both are fixed at creation and echoed back unchanged.
 */

import {
  type NcRuleTarget,
  type NcSchedule,
  type NcTargetOverrides,
  NcTargetOverridesSchema,
  scheduleForSendTimes,
} from '@dominevo/types'
import { browserTimeZone } from '@dominevo/ui-library'
import { z } from 'zod'
import i18n from '../../i18n/index'
import { NC_ADDON_ID } from './notification-texts.helpers'
import { overridesForSave, type TargetFieldsOf } from './rule-form-target-settings'
import { tagsForCreate, tagsForPatch } from './rule-tags-wire'

export { NC_ADDON_ID }

/** Shared with the Rules strip so the tab count and the list never diverge. */
export const DEVICE_REPORT_QUERY_KEY = ['notificationDeviceReports', 'list'] as const

export const NC_LIST_DEVICE_REPORT_RULES_ACTION = 'nc.listDeviceReportRules'
export const NC_UPSERT_DEVICE_REPORT_RULE_ACTION = 'nc.upsertDeviceReportRule'
export const NC_DELETE_DEVICE_REPORT_RULE_ACTION = 'nc.deleteDeviceReportRule'

export const DEVICE_REPORT_MIN_WINDOW_HOURS = 1
export const DEVICE_REPORT_MAX_WINDOW_HOURS = 744
export const DEVICE_REPORT_DEFAULT_WINDOW_HOURS = 24

/** The one capability and preset a report reads in v1. */
export const DEVICE_REPORT_ENERGY_CAP = 'energy-system'
export const DEVICE_REPORT_ENERGY_PRESET = 'energy-summary'

const NcScheduleViewSchema = z.object({
  timezone: z.string().min(1),
  windows: z
    .array(
      z.object({
        days: z.array(z.number().int().min(0).max(6)).min(1),
        startMinute: z
          .number()
          .int()
          .min(0)
          .max(24 * 60 - 1),
        endMinute: z
          .number()
          .int()
          .min(0)
          .max(24 * 60 - 1),
      }),
    )
    .min(1),
  invert: z.boolean().optional(),
})

const DeviceReportRuleViewSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  enabled: z.boolean(),
  schedule: NcScheduleViewSchema,
  deviceId: z.number().int().positive(),
  cap: z.string(),
  preset: z.string(),
  windowHours: z.number().int(),
  targets: z.array(z.object({ targetId: z.string().min(1) })).min(1),
  template: z.object({ title: z.string().optional(), body: z.string().optional() }).optional(),
  priority: z.number().int(),
  /** Absent on a hub that predates the infographic: it reads as on, the rule default. */
  attachChart: z.boolean().optional(),
  targetOverrides: NcTargetOverridesSchema.optional(),
  generatedAt: z.number().optional(),
  readOnly: z.boolean().optional(),
  /** Operator labels (D1054). */
  tags: z.array(z.string()).optional(),
})

export type DeviceReportRuleView = z.infer<typeof DeviceReportRuleViewSchema>

const ListSchema = z.object({ rules: z.array(DeviceReportRuleViewSchema) })

export function parseDeviceReportRules(raw: unknown): readonly DeviceReportRuleView[] | null {
  const parsed = ListSchema.safeParse(raw)
  return parsed.success ? parsed.data.rules : null
}

export function isEditableDeviceReportRule(rule: DeviceReportRuleView): boolean {
  return rule.readOnly !== true
}

export type DeviceReportTabKey = 'basics' | 'schedule' | 'targets' | 'template'

export const NC_DEVICE_REPORT_TABS: readonly {
  readonly key: DeviceReportTabKey
  readonly label: string
}[] = [
  {
    key: 'basics',
    get label() {
      return i18n.t('helpers.notificationDeviceReport.tab_basics')
    },
  },
  {
    key: 'schedule',
    get label() {
      return i18n.t('helpers.notificationDeviceReport.tab_schedule')
    },
  },
  {
    key: 'targets',
    get label() {
      return i18n.t('helpers.notificationDeviceReport.tab_targets')
    },
  },
  {
    key: 'template',
    get label() {
      return i18n.t('helpers.notificationDeviceReport.tab_template')
    },
  },
]

export const DEFAULT_DEVICE_REPORT_TAB: DeviceReportTabKey = 'basics'

export interface DeviceReportFormState {
  readonly name: string
  readonly enabled: boolean
  /** `null` until a device is picked. */
  readonly deviceId: number | null
  readonly windowHours: number
  readonly priority: number
  /** Attach the infographic PNG to the notification. */
  readonly attachChart: boolean
  readonly schedule: NcSchedule
  readonly targetIds: readonly string[]
  readonly templateTitle: string
  readonly templateBody: string
  readonly targetOverrides: NcTargetOverrides
  /** Operator labels (D1054); `[]` = none. */
  readonly tags: readonly string[]
}

function defaultSchedule(): NcSchedule {
  return scheduleForSendTimes(
    [{ days: [0, 1, 2, 3, 4, 5, 6], minute: 8 * 60 }],
    browserTimeZone() || 'UTC',
  )
}

export function emptyDeviceReportForm(): DeviceReportFormState {
  return {
    name: i18n.t('helpers.notificationDeviceReport.defaultName'),
    enabled: true,
    deviceId: null,
    windowHours: DEVICE_REPORT_DEFAULT_WINDOW_HOURS,
    priority: 3,
    attachChart: true,
    schedule: defaultSchedule(),
    targetIds: [],
    templateTitle: '',
    templateBody: '',
    targetOverrides: {},
    tags: [],
  }
}

export function deviceReportRuleToForm(rule: DeviceReportRuleView): DeviceReportFormState {
  return {
    name: rule.name,
    enabled: rule.enabled,
    deviceId: rule.deviceId,
    windowHours: rule.windowHours,
    priority: rule.priority,
    attachChart: rule.attachChart ?? true,
    schedule: rule.schedule,
    targetIds: rule.targets.map((t) => t.targetId),
    templateTitle: rule.template?.title ?? '',
    templateBody: rule.template?.body ?? '',
    targetOverrides: rule.targetOverrides ?? {},
    tags: [...(rule.tags ?? [])],
  }
}

export function isDeviceReportFormValid(form: DeviceReportFormState): boolean {
  return (
    form.name.trim().length > 0 &&
    form.deviceId !== null &&
    form.targetIds.length > 0 &&
    Number.isInteger(form.windowHours) &&
    form.windowHours >= DEVICE_REPORT_MIN_WINDOW_HOURS &&
    form.windowHours <= DEVICE_REPORT_MAX_WINDOW_HOURS &&
    form.schedule.windows.length > 0
  )
}

export function buildDeviceReportCreateInput(
  form: DeviceReportFormState,
  fieldsOf?: TargetFieldsOf,
): Record<string, unknown> {
  const targetOverrides = overridesForSave(form.targetIds, form.targetOverrides, fieldsOf)
  const targets: NcRuleTarget[] = form.targetIds.map((targetId) => ({
    targetId,
  }))
  const title = form.templateTitle.trim()
  const body = form.templateBody.trim()
  return {
    name: form.name.trim(),
    enabled: form.enabled,
    ...(form.deviceId !== null ? { deviceId: form.deviceId } : {}),
    cap: DEVICE_REPORT_ENERGY_CAP,
    preset: DEVICE_REPORT_ENERGY_PRESET,
    windowHours: form.windowHours,
    priority: form.priority,
    attachChart: form.attachChart,
    schedule: form.schedule,
    targets,
    ...(Object.keys(targetOverrides).length > 0 ? { targetOverrides } : {}),
    ...tagsForCreate(form.tags),
    ...(title.length > 0 || body.length > 0
      ? {
          template: {
            ...(title.length > 0 ? { title } : {}),
            ...(body.length > 0 ? { body } : {}),
          },
        }
      : {}),
  }
}

/** `cap` and `preset` are fixed at creation, so a patch never carries them. */
export function buildDeviceReportPatch(
  form: DeviceReportFormState,
  existing: DeviceReportRuleView,
  fieldsOf?: TargetFieldsOf,
): Record<string, unknown> {
  const {
    tags: _tags,
    cap: _cap,
    preset: _preset,
    ...create
  } = buildDeviceReportCreateInput(form, fieldsOf)
  return {
    ...create,
    ...tagsForPatch(form.tags, existing.tags),
    // The map replaces the stored one whole; `{}` clears it, only on a rule that had one.
    ...(create['targetOverrides'] === undefined &&
    Object.keys(existing.targetOverrides ?? {}).length > 0
      ? { targetOverrides: {} }
      : {}),
    template:
      form.templateTitle.trim().length === 0 &&
      form.templateBody.trim().length === 0 &&
      existing.template !== undefined
        ? null
        : create['template'],
  }
}

export function deviceReportWindowLabel(windowHours: number): string {
  return i18n.t('helpers.notificationDeviceReport.window', {
    count: windowHours,
  })
}
