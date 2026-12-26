/** The two kinds of device report, one person's and everyone's, with their form and summary. */
import {
  type ConfigSection,
  type Locale,
  type NcSchedule,
  type RuleKind,
  sendTimesForEditor,
} from '@dominevo/types'
import {
  DEVICE_REPORT_DEFAULT_WINDOW_HOURS,
  DEVICE_REPORT_ENERGY_CAP,
  DEVICE_REPORT_ENERGY_PRESET,
  DEVICE_REPORT_MAX_WINDOW_HOURS,
  DEVICE_REPORT_MIN_WINDOW_HOURS,
  type NcDeviceReportRule,
} from '../device-report/device-report-rule.js'
import { ruleCountText, ruleText } from './texts.js'

export const DEVICE_REPORT_KIND_ID = 'device-report'
export const DEVICE_REPORT_EVERYONE_KIND_ID = 'device-report-everyone'

/** Every day at 08:00, on the hub's clock. */
const DEFAULT_SCHEDULE: NcSchedule = {
  windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 479, endMinute: 480 }],
}

function formSections(locale: Locale, personal: boolean): readonly ConfigSection[] {
  const text = (key: string): string => ruleText(locale, `deviceReport.form.${key}`)
  return [
    {
      id: 'what',
      title: text('what'),
      fields: [
        {
          type: 'device-select',
          key: 'deviceId',
          label: text('device'),
          description: text(personal ? 'deviceFixed' : 'deviceHelp'),
          deviceFilter: { caps: [DEVICE_REPORT_ENERGY_CAP] },
          required: true,
          disabled: personal,
        },
        {
          type: 'number',
          key: 'windowHours',
          label: text('windowHours'),
          description: text('windowHoursHelp'),
          min: DEVICE_REPORT_MIN_WINDOW_HOURS,
          max: DEVICE_REPORT_MAX_WINDOW_HOURS,
          step: 1,
          required: true,
        },
        { type: 'boolean', key: 'attachChart', label: text('attachChart') },
      ],
    },
    {
      id: 'when',
      title: text('when'),
      fields: [
        {
          type: 'schedule',
          key: 'schedule',
          label: text('schedule'),
          description: text('scheduleHelp'),
          mode: 'times',
          required: true,
        },
        {
          type: 'notification-target-multiselect',
          key: 'targetIds',
          label: text('targets'),
          required: true,
        },
        { type: 'number', key: 'priority', label: text('priority'), min: 1, max: 5, step: 1 },
      ],
    },
    {
      id: 'text',
      title: text('text'),
      description: text('textHelp'),
      fields: [
        { type: 'text', key: 'templateTitle', label: text('title') },
        { type: 'textarea', key: 'templateBody', label: text('body'), rows: 6 },
      ],
    },
  ]
}

/**
 * A report reads one device's history on behalf of the rule, so choosing the device is an
 * administrator's: a person's own report is only edited, never made or pointed elsewhere by them.
 */
function deviceReportKind(locale: Locale, personal: boolean): RuleKind {
  const text = (key: string): string => ruleText(locale, `deviceReport.${key}`)
  return {
    kindId: personal ? DEVICE_REPORT_KIND_ID : DEVICE_REPORT_EVERYONE_KIND_ID,
    label: text(personal ? 'label' : 'labelEveryone'),
    description: text(personal ? 'description' : 'descriptionEveryone'),
    icon: 'zap',
    level: personal ? 'personal' : 'admin',
    ...(personal ? {} : { houseRules: 'readable' as const }),
    cardinality: 'many',
    canCreate: !personal,
    canTest: false,
    deviceFields: ['deviceId'],
    targetFields: ['targetIds'],
    defaults: {
      cap: DEVICE_REPORT_ENERGY_CAP,
      preset: DEVICE_REPORT_ENERGY_PRESET,
      windowHours: DEVICE_REPORT_DEFAULT_WINDOW_HOURS,
      attachChart: true,
      priority: 3,
      schedule: DEFAULT_SCHEDULE,
      targetIds: [],
    },
    form: { sections: [...formSections(locale, personal)] },
  }
}

export function deviceReportKinds(locale: Locale): RuleKind[] {
  return [deviceReportKind(locale, true), deviceReportKind(locale, false)]
}

function clockOf(minute: number): string {
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${two(Math.floor(minute / 60))}:${two(minute % 60)}`
}

/** One line for the list. A reader of a rule for everyone sees it too, so it names no target. */
export function deviceReportSummary(
  locale: Locale,
  rule: NcDeviceReportRule,
  deviceName: string | undefined,
): string {
  const times = (sendTimesForEditor(rule.schedule)?.times ?? []).map((time) => clockOf(time.minute))
  const own = Object.keys(rule.targetOverrides ?? {}).length
  return [
    deviceName ?? ruleText(locale, 'deviceReport.summary.device', { id: rule.deviceId }),
    [...new Set(times)].join(', '),
    ruleCountText(locale, 'deviceReport.summary.window', rule.windowHours),
    own > 0 ? ruleCountText(locale, 'deviceReport.summary.ownSettings', own) : '',
  ]
    .filter((part) => part !== '')
    .join(' · ')
}
