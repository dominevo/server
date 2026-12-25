/**
 * calendar-notify-hub — the person's own reminder rule as the hub keeps it, and what a change of it sends. The rule is one
 * of the calendars' notification rules, read and saved through the hub's one door for them (`appRules`). Pure.
 *
 * The rule's own switch is `enabled`; everything else is its `config`, which the hub merges by top-level key: a change
 * sends the keys it touches, and `followed` whole, built on the rule it was read from (`ifRev`).
 */
import type {
  AppRuleList,
  AppRuleSources,
  CalendarNotificationsAnswer,
  CalendarNotificationsPatch,
  CalendarReminder,
  FollowedCalendar,
  MyCalendarNotifications,
  SaveAppRuleInput,
  SavedRule,
  SourceRule,
} from './calendar-types.js'

export const CALENDARS_ADDON_ID = 'calendars'
const REMINDERS_KIND_ID = 'reminders'

/** What the two reads say together: an answer, no such rule on this hub, or an answer that cannot be used. */
export type NotifyHubRead =
  | { readonly status: 'ready'; readonly answer: CalendarNotificationsAnswer }
  | { readonly status: 'absent' }
  | { readonly status: 'failed' }

const FAILED: NotifyHubRead = { status: 'failed' }

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function remindersOf(value: unknown): CalendarReminder[] | null {
  if (!Array.isArray(value)) return null
  const entries: readonly unknown[] = value
  const out: CalendarReminder[] = []
  for (const entry of entries) {
    if (!isRecord(entry) || typeof entry['minutesBefore'] !== 'number') return null
    out.push({ minutesBefore: entry['minutesBefore'] })
  }
  return out
}

function followedOf(value: unknown): Record<string, FollowedCalendar> | null {
  if (!isRecord(value)) return null
  const out: Record<string, FollowedCalendar> = {}
  for (const [calendarId, entry] of Object.entries(value)) {
    const reminders = isRecord(entry) ? remindersOf(entry['reminders']) : null
    if (!isRecord(entry) || typeof entry['enabled'] !== 'boolean' || reminders === null) return null
    out[calendarId] = { enabled: entry['enabled'], reminders }
  }
  return out
}

/** What of a rule holds its settings: a listed rule and a saved one both have it. */
type RuleSettings = Pick<SourceRule, 'enabled' | 'config'>

/** The settings of the rule; `null` when it holds something this app cannot read. */
export function settingsOfRule(rule: RuleSettings): MyCalendarNotifications | null {
  const { allDayTime, mute, destinationIds } = rule.config
  const followed = followedOf(rule.config['followed'])
  if (followed === null || !isRecord(allDayTime) || !Array.isArray(destinationIds)) return null
  const { daysBefore, minuteOfDay } = allDayTime
  if (typeof daysBefore !== 'number' || typeof minuteOfDay !== 'number') return null
  const untilMs = isRecord(mute) ? mute['untilMs'] : null
  if (untilMs !== null && typeof untilMs !== 'number') return null
  const ids: readonly unknown[] = destinationIds
  return {
    remindersEnabled: rule.enabled,
    followed,
    allDayTime: { daysBefore, minuteOfDay },
    mute: isRecord(mute) ? { untilMs } : null,
    destinationIds: ids.filter((id): id is string => typeof id === 'string'),
  }
}

/** The answer once the hub changed the rule, its chosen devices as they are now: what may be chosen stays as it was read. */
export function answerWithRule(
  answer: CalendarNotificationsAnswer,
  rule: SavedRule,
): CalendarNotificationsAnswer {
  const settings = settingsOfRule(rule)
  if (settings === null) throw new Error('the saved calendar notifications cannot be read')
  return { ...answer, settings, knownDestinations: rule.knownTargets ?? null, rule: { id: rule.id, name: rule.name, rev: rule.rev } }
}

export function readNotifyHub(
  list: AppRuleList | null,
  sources: AppRuleSources | null,
): NotifyHubRead {
  if (list === null || sources === null) return { status: 'absent' }
  const rule = list.rules.find(
    (entry) => entry.addonId === CALENDARS_ADDON_ID && entry.kindId === REMINDERS_KIND_ID,
  )
  const kinds = sources.sources.find((source) => source.addonId === CALENDARS_ADDON_ID)
  if (rule === undefined) {
    // Calendars that did not answer, or not in full, are not a hub without the rule.
    const silent = [...list.sources, ...sources.sources].some(
      (source) => source.addonId === CALENDARS_ADDON_ID && source.status !== 'ok',
    )
    return silent ? FAILED : { status: 'absent' }
  }
  const settings = settingsOfRule(rule)
  const kind = kinds?.kinds.find((entry) => entry.kindId === REMINDERS_KIND_ID)
  const suggestedReminders = remindersOf(kind?.defaults['suggestedReminders'])
  if (settings === null || suggestedReminders === null) return FAILED
  return {
    status: 'ready',
    answer: {
      settings,
      destinationOptions: sources.targetOptions,
      knownDestinations: rule.knownTargets ?? null,
      suggestedReminders,
      rule: { id: rule.id, name: rule.name, rev: rule.rev },
    },
  }
}

export function saveInputOf(
  { rule, settings }: CalendarNotificationsAnswer,
  patch: CalendarNotificationsPatch,
): SaveAppRuleInput {
  const { remindersEnabled, followed, ...config } = patch
  return {
    addonId: CALENDARS_ADDON_ID,
    kindId: REMINDERS_KIND_ID,
    id: rule.id,
    ifRev: rule.rev,
    name: rule.name,
    enabled: remindersEnabled ?? settings.remindersEnabled,
    config: {
      ...config,
      ...(followed !== undefined ? { followed: { ...settings.followed, ...followed } } : {}),
    },
  }
}
