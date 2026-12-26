/**
 * The rules the apps offer (planning#1504), as the Rules page shows and edits them. The page knows
 * no app: the kinds, their names and their form come from `app-rules`.
 */
import {
  LocaleSchema,
  type AppRule,
  type AppRuleKnownTarget,
  type AppRuleSource,
  type AppRuleSourceStatus,
  type AppRuleTargetOption,
  type AppRuleTargets,
  type ConfigField,
  type ConfigUISchema,
  type Locale,
  type RuleChangeResult,
  type RuleKind,
} from '@dominevo/types'
import { WEB_FIELD_WIDGETS } from '@dominevo/ui-library'
import { z } from 'zod'
import i18n from '../../i18n/index'
import { sendTimesLabel } from './notification-digest.helpers'
import { NC_ADDON_ID } from './notification-texts.helpers'
import { NcScheduleViewSchema } from './notification-schedule-view'

export const APP_RULES_QUERY_KEY = ['appRules'] as const
export const NC_LIST_CALENDAR_EVENTS_RULES_ACTION = 'nc.listCalendarEventsRules'
export const NC_DELETE_CALENDAR_EVENTS_RULE_ACTION = 'nc.deleteCalendarEventsRule'

/** One row of the family. */
export interface SourceRuleView {
  /** Unique within its addon only. */
  readonly id: string
  readonly addonId: string
  readonly name: string
  readonly enabled: boolean
  readonly kindLabel: string
  readonly summary?: string
  readonly ownerName?: string
  readonly targets: AppRuleTargets
  /** Its destinations as they are now, one that is missing is gone; absent = nothing is known. */
  readonly knownTargets?: readonly AppRuleKnownTarget[]
  /** Epoch ms; absent = never, or the app does not say. */
  readonly lastSentAt?: number
  readonly tags?: readonly string[]
  readonly deletable: boolean
  /** The rule to edit; `null` for a calendar digest that is still in the notification centre. */
  readonly rule: AppRule | null
}

export function currentLocale(): Locale {
  return LocaleSchema.safeParse(i18n.language.slice(0, 2)).data ?? 'en'
}

export function kindOf(
  sources: readonly AppRuleSource[],
  addonId: string,
  kindId: string,
): RuleKind | undefined {
  return sources
    .find((source) => source.addonId === addonId)
    ?.kinds.find((kind) => kind.kindId === kindId)
}

/** The labels of a rule that keeps some in its settings: the list filters and groups by them. */
function tagsIn(config: AppRule['config']): Pick<SourceRuleView, 'tags'> {
  const parsed = z.array(z.string()).safeParse(config['tags'])
  return parsed.success ? { tags: parsed.data } : {}
}

export function viewOfAppRule(rule: AppRule, sources: readonly AppRuleSource[]): SourceRuleView {
  const kind = kindOf(sources, rule.addonId, rule.kindId)
  return {
    id: rule.id,
    addonId: rule.addonId,
    name: rule.name,
    enabled: rule.enabled,
    kindLabel: kind?.label ?? rule.kindId,
    ...(rule.summary !== undefined ? { summary: rule.summary } : {}),
    ...(rule.ownerName !== undefined ? { ownerName: rule.ownerName } : {}),
    targets: rule.targets,
    ...(rule.knownTargets !== undefined ? { knownTargets: rule.knownTargets } : {}),
    ...(rule.lastSentAt !== undefined ? { lastSentAt: rule.lastSentAt } : {}),
    ...tagsIn(rule.config),
    // The one rule a person always has of such a kind exists on its own: nothing to delete.
    deletable: rule.readOnly !== true && (kind?.canCreate === true || kind?.cardinality === 'many'),
    rule,
  }
}

const DigestLeftHereSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  enabled: z.boolean(),
  schedule: NcScheduleViewSchema,
  targets: z.array(z.object({ targetId: z.string() })),
  tags: z.array(z.string()).optional(),
  /** Absent from an older notification centre, which says nothing about the move. */
  notMoved: z.string().nullish(),
})

function moveLabel(notMoved: string | null | undefined): readonly string[] {
  if (notMoved === undefined) return []
  return notMoved === null
    ? [i18n.t('system.sourceRules.movesSoon')]
    : [i18n.t('system.sourceRules.staysBecause', { reason: notMoved })]
}

/** The calendar digests the notification centre still sends itself; `null` = not readable. */
export function parseDigestsLeftHere(raw: unknown): readonly SourceRuleView[] | null {
  const parsed = z.object({ rules: z.array(DigestLeftHereSchema) }).safeParse(raw)
  if (!parsed.success) return null
  return parsed.data.rules.map((rule) => ({
    id: rule.id,
    addonId: NC_ADDON_ID,
    name: rule.name,
    enabled: rule.enabled,
    kindLabel: i18n.t('system.sourceRules.digestLeftHere'),
    summary: [sendTimesLabel(rule.schedule), ...moveLabel(rule.notMoved)].join(' · '),
    targets: { kind: 'ids', ids: rule.targets.map((target) => target.targetId) },
    ...(rule.tags !== undefined ? { tags: rule.tags } : {}),
    deletable: true,
    rule: null,
  }))
}

/** One rule is one row, also while the calendars have it and the notification centre does not know. */
export function mergeSourceRules(
  appRules: readonly SourceRuleView[],
  leftHere: readonly SourceRuleView[],
): readonly SourceRuleView[] {
  const known = new Set(appRules.map((rule) => rule.id))
  return [...appRules, ...leftHere.filter((rule) => !known.has(rule.id))]
}

/** One line per app whose rules or kinds could be read only in part. */
export function partialLabels(sources: readonly AppRuleSourceStatus[]): readonly string[] {
  return sources
    .filter((source) => source.status === 'partial')
    .map(({ addonId, skipped, skippedIds }) =>
      [
        i18n.t('system.sourceRules.partial', { addon: addonId, count: skipped ?? 1 }),
        ...(skippedIds !== undefined && skippedIds.length > 0 ? [skippedIds.join(', ')] : []),
      ].join(': '),
    )
}

/** Why a change was not made, in words; `null` = it was made. */
export function refusalOf(result: RuleChangeResult): string | null {
  switch (result.status) {
    case 'saved':
    case 'done':
      return null
    case 'invalid':
      return result.issues.map((issue) => issue.message).join(' ')
    case 'conflict':
      return i18n.t('system.sourceRules.changedMeanwhile')
    case 'not-found':
      return i18n.t('system.sourceRules.notFound')
    case 'refused':
      return result.message
  }
}

function valueAt(config: Readonly<Record<string, unknown>>, key: string): readonly string[] {
  const value = config[key]
  const all: readonly unknown[] = Array.isArray(value) ? value : [value]
  return all.filter((entry): entry is string => typeof entry === 'string' && entry !== '')
}

function noticeField(key: string, label: string, content: string): ConfigField {
  return { type: 'info', key: `${key}:notice`, label, content, variant: 'warning' }
}

interface FormInput {
  readonly form: ConfigUISchema
  readonly config: Readonly<Record<string, unknown>>
  readonly targetOptions: readonly AppRuleTargetOption[] | null
  /** The stored rule; `null` for a new one. */
  readonly rule: Pick<AppRule, 'targets' | 'knownTargets'> | null
}

/**
 * A chosen target the options leave out. They may be incomplete, so that alone says nothing: only
 * what the rule says about its own targets tells the name, or that the target is gone.
 */
function labelOfMissing(id: string, rule: FormInput['rule']): string {
  const known = rule?.knownTargets
  const label = known?.find((target) => target.id === id)?.label
  if (label !== undefined) return label
  const named = rule?.targets.kind === 'ids' && rule.targets.ids.includes(id)
  return known !== undefined && named
    ? i18n.t('system.sourceRules.goneTarget', { id })
    : i18n.t('system.sourceRules.uncheckedTarget', { id })
}

/**
 * The app's form as this page can draw it. The targets to choose from are those of the rule's
 * OWNER, not the administrator's. A field this page does not know, and a target field whose choices
 * could not be read, become a line that says so: their stored value is not touched by a save.
 */
export function drawableForm({ form, config, targetOptions, rule }: FormInput): ConfigUISchema {
  const targetField = (field: Extract<ConfigField, { type: `notification-target-${string}` }>) => {
    if (targetOptions === null) {
      return noticeField(field.key, field.label, i18n.t('system.sourceRules.targetsUnread'))
    }
    const known = new Set(targetOptions.map((option) => option.id))
    const options = [
      ...targetOptions.map((option) => ({ value: option.id, label: option.label })),
      ...valueAt(config, field.key)
        .filter((id) => !known.has(id))
        .map((id) => ({ value: id, label: labelOfMissing(id, rule) })),
    ]
    return field.type === 'notification-target-select'
      ? { ...field, type: 'select' as const, options }
      : { ...field, type: 'multiselect' as const, options }
  }
  const drawable = (field: ConfigField): ConfigField => {
    switch (field.type) {
      case 'notification-target-select':
      case 'notification-target-multiselect':
        return targetField(field)
      case 'group':
        return { ...field, fields: field.fields.map(drawable) }
      case 'sub-tabs':
        return {
          ...field,
          tabs: field.tabs.map((tab) => ({ ...tab, fields: tab.fields.map(drawable) })),
        }
      default: {
        if (field.type in WEB_FIELD_WIDGETS) return field
        const label = 'label' in field ? field.label : field.key
        return noticeField(field.key, label, i18n.t('system.sourceRules.unsupportedField'))
      }
    }
  }
  return {
    ...form,
    sections: form.sections.map((section) => ({
      ...section,
      fields: section.fields.map(drawable),
    })),
  }
}

/** The keys of the form that differ from the stored ones; `null` = cleared. */
export function changedConfig(
  stored: Readonly<Record<string, unknown>>,
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const keys = new Set([...Object.keys(stored), ...Object.keys(values)])
  return Object.fromEntries(
    [...keys]
      .filter((key) => JSON.stringify(stored[key]) !== JSON.stringify(values[key]))
      .map((key) => [key, values[key] ?? null]),
  )
}

/** The operator's changes put over a newer stored config. */
export function rebasedConfig(
  newer: Readonly<Record<string, unknown>>,
  changes: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries({ ...newer, ...changes }).filter(([, value]) => value !== null),
  )
}

export interface CreatableKind {
  readonly key: string
  readonly addonId: string
  readonly kind: RuleKind
}

export function creatableKinds(sources: readonly AppRuleSource[]): readonly CreatableKind[] {
  return sources.flatMap(({ addonId, kinds }) =>
    kinds
      .filter((kind) => kind.canCreate)
      .map((kind) => ({ key: `${addonId}/${kind.kindId}`, addonId, kind })),
  )
}
