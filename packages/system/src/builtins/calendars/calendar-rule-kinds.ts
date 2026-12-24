/** The two kinds of notification rule the calendars offer, and their forms (planning#1504). */
import {
  CALENDARS_VIEW_FEATURE,
  sendTimesForEditor,
  type CalendarReminder,
  type ConfigOption,
  type Locale,
  type MyCalendarNotifications,
  type RuleKind,
} from '@dominevo/types'
import { calendarCountText, calendarText } from './calendar-texts.js'
import {
  DIGEST_KIND_ID,
  DIGEST_MAX_CALENDARS,
  DIGEST_MAX_HORIZON_DAYS,
  DIGEST_MAX_TARGETS,
  DIGEST_MIN_HORIZON_DAYS,
  type DigestConfig,
} from './digest/digest-rule.js'

export const REMINDERS_KIND_ID = 'reminders'

/** Every day at 07:00, on the hub's clock. */
const DEFAULT_SCHEDULE: DigestConfig['schedule'] = {
  windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 419, endMinute: 420 }],
}

export function digestKind(locale: Locale, calendars: readonly ConfigOption[]): RuleKind {
  const text = (key: string): string => calendarText(locale, `digest.${key}`)
  return {
    kindId: DIGEST_KIND_ID,
    label: text('label'),
    description: text('description'),
    icon: 'calendar-days',
    level: 'personal',
    cardinality: 'many',
    feature: CALENDARS_VIEW_FEATURE,
    canCreate: true,
    canTest: false,
    defaults: {
      horizonDays: 7,
      deliverEmpty: false,
      priority: 3,
      schedule: DEFAULT_SCHEDULE,
      targetIds: [],
    },
    form: {
      sections: [
        {
          id: 'what',
          title: text('what'),
          fields: [
            {
              type: 'multiselect',
              key: 'calendars',
              label: text('calendars'),
              description: text('calendarsHelp'),
              options: calendars,
              maxItems: DIGEST_MAX_CALENDARS,
            },
            {
              type: 'multiselect',
              key: 'calendarsExclude',
              label: text('calendarsExclude'),
              description: text('calendarsExcludeHelp'),
              options: calendars,
              maxItems: DIGEST_MAX_CALENDARS,
            },
            {
              type: 'number',
              key: 'horizonDays',
              label: text('horizonDays'),
              min: DIGEST_MIN_HORIZON_DAYS,
              max: DIGEST_MAX_HORIZON_DAYS,
              step: 1,
              required: true,
            },
            { type: 'boolean', key: 'deliverEmpty', label: text('deliverEmpty') },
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
              mode: 'times',
              required: true,
            },
            {
              type: 'notification-target-multiselect',
              key: 'targetIds',
              label: text('targets'),
              maxItems: DIGEST_MAX_TARGETS,
              required: true,
            },
            {
              type: 'number',
              key: 'priority',
              label: text('priority'),
              description: text('priorityHelp'),
              min: 1,
              max: 5,
              step: 1,
            },
          ],
        },
      ],
    },
  }
}

/** A reminder rule's `config`: its on/off switch is the rule's own `enabled`, not a second one. */
export type RemindersConfig = Omit<MyCalendarNotifications, 'remindersEnabled'>

export function remindersConfigOf(settings: MyCalendarNotifications): RemindersConfig {
  const { remindersEnabled: _enabled, ...config } = settings
  return config
}

/** What a calendar followed for the first time starts with, so no app holds a default. */
export const SUGGESTED_REMINDERS_KEY = 'suggestedReminders'
const SUGGESTED_REMINDERS: readonly CalendarReminder[] = [{ minutesBefore: 30 }]

export function remindersKind(locale: Locale, defaults: MyCalendarNotifications): RuleKind {
  const text = (key: string): string => calendarText(locale, `reminders.${key}`)
  return {
    kindId: REMINDERS_KIND_ID,
    label: text('label'),
    description: text('description'),
    icon: 'bell',
    level: 'personal',
    cardinality: 'one-per-person',
    feature: CALENDARS_VIEW_FEATURE,
    canCreate: false,
    canTest: false,
    // `suggestedReminders` is for the app that draws the calendars; it is no setting, a save drops it.
    defaults: {
      ...remindersConfigOf(defaults),
      [SUGGESTED_REMINDERS_KEY]: [...SUGGESTED_REMINDERS],
    },
    form: {
      sections: [
        {
          id: 'reminders',
          title: text('label'),
          fields: [
            {
              type: 'info',
              key: 'elsewhere',
              label: text('elsewhere'),
              content: text('elsewhereHelp'),
            },
            {
              type: 'notification-target-multiselect',
              key: 'destinationIds',
              label: text('targets'),
              description: text('targetsHelp'),
              maxItems: 20,
            },
          ],
        },
      ],
    },
  }
}

function clockOf(minute: number): string {
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${two(Math.floor(minute / 60))}:${two(minute % 60)}`
}

export function digestSummary(locale: Locale, config: DigestConfig): string {
  const sendTimes = sendTimesForEditor(config.schedule)?.times ?? []
  const times = [...new Set(sendTimes.map((time) => clockOf(time.minute)))]
  const only = config.calendars?.length ?? 0
  const except = config.calendarsExclude?.length ?? 0
  const scope =
    only > 0
      ? calendarCountText(locale, 'digest.summaryOnly', only)
      : except > 0
        ? calendarText(locale, 'digest.summaryExcept', { count: except })
        : calendarText(locale, 'digest.summaryAll')
  const days = calendarCountText(locale, 'digest.summaryDays', config.horizonDays)
  return [times.join(', '), days, scope].filter((part) => part !== '').join(' · ')
}

export function remindersSummary(
  locale: Locale,
  settings: MyCalendarNotifications,
  muted: boolean,
): string {
  const followed = Object.values(settings.followed).filter((entry) => entry.enabled).length
  const text = calendarCountText(locale, 'reminders.summary', followed)
  return muted ? `${text} · ${calendarText(locale, 'reminders.summaryMuted')}` : text
}
