/** The person's reminder rule as the hub's `appRules` answers it, for the specs that need a hub with calendar notifications. */
import type { AppRuleList, AppRuleSources, CalendarNotificationDestination, CalendarReminder, MyCalendarNotifications, SourceRule } from '../../calendar-types.js'
import { host } from './fake-host.js'

export const DEFAULTS: MyCalendarNotifications = { remindersEnabled: true, followed: {}, allDayTime: { daysBefore: 0, minuteOfDay: 480 }, mute: null, destinationIds: [] }

export function ruleOf({ remindersEnabled, ...config }: MyCalendarNotifications, rev = 1): SourceRule {
  return { id: 'reminders:u1', kindId: 'reminders', name: 'Calendar reminders', enabled: remindersEnabled, ownerUserId: 'u1', config, rev, targets: config.destinationIds.length > 0 ? { kind: 'ids', ids: config.destinationIds } : { kind: 'own-devices' }, createdAt: 0, updatedAt: 0 }
}
export function listOf(settings: MyCalendarNotifications, rev = 1): AppRuleList {
  const digest = { ...ruleOf(settings, rev), id: 'd1', kindId: 'digest', config: {}, addonId: 'calendars' }
  return { rules: [digest, { ...ruleOf(settings, rev), addonId: 'calendars' }], sources: [{ addonId: 'calendars', status: 'ok' }] }
}
export function sourcesOf(targetOptions: CalendarNotificationDestination[] | null, suggestedReminders: CalendarReminder[] = []): AppRuleSources {
  const kind = { kindId: 'reminders', label: 'Calendar reminders', icon: 'bell', level: 'personal' as const, cardinality: 'one-per-person' as const, form: { sections: [] }, defaults: { suggestedReminders }, canTest: false, canCreate: false }
  return { sources: [{ addonId: 'calendars', status: 'ok', kinds: [kind] }], targetOptions }
}

/** A hub that holds `settings` and offers no device. */
export function hubHolds(settings: Partial<MyCalendarNotifications> = {}): void {
  Object.assign(host.hub, rulesOfHub(settings))
}
export function rulesOfHub(settings: Partial<MyCalendarNotifications> = {}): Record<string, unknown> {
  return { 'appRules.list': listOf({ ...DEFAULTS, ...settings }), 'appRules.listSources': sourcesOf([]) }
}
