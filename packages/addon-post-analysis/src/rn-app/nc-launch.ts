/**
 * nc-launch — the places the app can be opened at (host API 10 `useKitLaunchParams`): a section, a Settings
 * page, a rule, or a rule's delivery history. Pure: it turns the raw query into a validated place and drops
 * what this person or this viewer cannot show (the Alarm page is admin only, "This phone" needs API 10).
 */
import { parseDeliveryTarget } from './inbox-model.js'
import { NC_SECTIONS, type NcRole, type NcSectionId, type NcSettingsPageId } from './nc-model.js'

export type NcRuleFamilyId = 'event' | 'timelapse' | 'summary'

export interface NcLaunch {
  readonly section: NcSectionId | null
  readonly settingsPage: NcSettingsPageId | null
  /** A rule to open in its editor. */
  readonly rule: { readonly family: NcRuleFamilyId; readonly ruleId: string } | null
  /** A rule whose delivery history to open (admin). */
  readonly ruleHistory: string | null
  /** A rule whose notifications the History / Activity section opens filtered to (`section=history&rule=<id>`). */
  readonly historyRule: string | null
  /** The `dlv_` reference of a delivery to open (`target=delivery:<ref>`, planning#1441). */
  readonly delivery: string | null
}

export const NO_LAUNCH: NcLaunch = {
  section: null,
  settingsPage: null,
  rule: null,
  ruleHistory: null,
  historyRule: null,
  delivery: null,
}

/** Every section the app has: a new `NC_SECTIONS` row is a launch target with no edit here. */
const SECTIONS: readonly NcSectionId[] = NC_SECTIONS.map((s) => s.id)
const PAGES: readonly NcSettingsPageId[] = ['phone', 'targets', 'snooze', 'alarm', 'deliveries']
const FAMILIES: readonly NcRuleFamilyId[] = ['event', 'timelapse', 'summary']

function pick<T extends string>(options: readonly T[], value: string | undefined): T | null {
  return options.find((o) => o === value) ?? null
}

function filled(value: string | undefined): string | null {
  return value === undefined || value.trim() === '' ? null : value
}

export interface LaunchContext {
  readonly role: NcRole
  readonly phone: boolean
}

/** The place the query names, narrowed to what this person and viewer can show. */
export function parseLaunch(
  params: Readonly<Record<string, string>>,
  ctx: LaunchContext,
): NcLaunch {
  const ruleId = filled(params['rule'])
  const historyId = ctx.role === 'admin' ? filled(params['ruleHistory']) : null
  const rawPage = pick(PAGES, params['settingsPage'])
  const page =
    (rawPage === 'alarm' || rawPage === 'deliveries') && ctx.role !== 'admin'
      ? null
      : rawPage === 'phone' && !ctx.phone
        ? null
        : rawPage
  let section = pick(SECTIONS, params['section'])
  // `section=history&rule=<id>` is the History filtered to that rule; a `rule` alone is its editor.
  const historyRule = section === 'history' && page === null && historyId === null ? ruleId : null
  const rule =
    ruleId === null || historyRule !== null
      ? null
      : { family: pick(FAMILIES, params['ruleFamily']) ?? 'event', ruleId }
  const delivery = parseDeliveryTarget(params['target'])
  // A named place implies its section.
  if (delivery !== null && page === null && rule === null && historyId === null) section = 'history'
  else if (page !== null) section = 'settings'
  else if (rule !== null || historyId !== null) section = 'rules'
  return { section, settingsPage: page, rule, ruleHistory: historyId, historyRule, delivery }
}

/** True when the query names nothing the app can open. */
export function isEmptyLaunch(launch: NcLaunch): boolean {
  return (
    launch.section === null &&
    launch.settingsPage === null &&
    launch.rule === null &&
    launch.ruleHistory === null &&
    launch.historyRule === null &&
    launch.delivery === null
  )
}

/**
 * Where the kit keeps the active section: a launch that names a place gets its own key, so the section the
 * person left the app on never overrides the place they were sent to.
 */
export function launchStateKey(launch: NcLaunch): string {
  return isEmptyLaunch(launch)
    ? 'notifications'
    : `notifications:${launch.section ?? ''}:${launch.settingsPage ?? ''}:${launch.rule?.ruleId ?? ''}:${launch.ruleHistory ?? ''}:${launch.historyRule ?? ''}:${launch.delivery ?? ''}`
}

/**
 * Where an in-app jump to a Settings page lands: the Settings section with that page open and nothing else
 * named, so it is a place of its own (its own state key) and never the rule editor the person came from.
 */
export function launchForSettingsPage(page: NcSettingsPageId): NcLaunch {
  return { ...NO_LAUNCH, section: 'settings', settingsPage: page }
}
