/**
 * nc-model — the Notifications app's pure half: which sections a person sees, how the rule list reads,
 * the personal-rule draft and the wire payloads it produces, the snooze arithmetic and the notifier
 * rows. No React, no host module: the wording, the arithmetic and the WIRE SHAPE are unit-tested in
 * the node environment. Every shape is a zod schema of the cap types, read through `z.infer`.
 */
import { z } from 'zod'
import {
  areConditionsDirty,
  conditionsFromRule,
  EMPTY_CONDITIONS,
  mergeConditions,
  type ConditionsDraft,
} from './nc-rule-conditions.js'
import {
  areExtrasDirty,
  EMPTY_EXTRAS,
  extrasBlock,
  extrasForCreate,
  extrasFromRule,
  extrasPatch,
  type ExtrasPatch,
  type NcRuleClearKey,
  type RuleExtras,
} from './nc-rule-extras.js'
import {
  NcHistoryEntrySchema,
  NcRuleSchema,
  NcSnoozeInputSchema,
  NcSnoozeSchema,
  NcTaxonomySchema,
} from '@dominevo/types/client'

// ── Who is looking ─────────────────────────────────────────────────────────

/** The session as `auth.me` answers it; the role is derived here, never kept in a local flag. */
export const NcMeSchema = z.object({
  id: z.string(),
  username: z.string(),
  isAdmin: z.boolean().optional(),
})
export type NcMe = z.infer<typeof NcMeSchema>

export type NcRole = 'user' | 'admin'

export function roleOf(me: NcMe): NcRole {
  return me.isAdmin === true ? 'admin' : 'user'
}

// ── Sections: the slots the admin part of planning#927 step 2 fills ─────────

export type NcSectionId = 'rules' | 'history' | 'snooze' | 'targets'

export interface NcSection {
  readonly id: NcSectionId
  /** i18n key of the tab label. */
  readonly labelKey: string
  /** The lowest role that sees it; an admin section is a row here with `minRole: 'admin'`. */
  readonly minRole: NcRole
}

export const NC_SECTIONS: readonly NcSection[] = [
  { id: 'rules', labelKey: 'app.sections.rules', minRole: 'user' },
  { id: 'history', labelKey: 'app.sections.history', minRole: 'user' },
  { id: 'snooze', labelKey: 'app.sections.snooze', minRole: 'user' },
  { id: 'targets', labelKey: 'app.sections.targets', minRole: 'user' },
]

/** The sections a role sees, in order. The server gates every action regardless; this only hides. */
export function sectionsFor(role: NcRole): readonly NcSection[] {
  return NC_SECTIONS.filter((s) => s.minRole === 'user' || role === 'admin')
}

// ── Rules ──────────────────────────────────────────────────────────────────

/** A rule as `nc.listRules` serves it: the stored rule plus the server's `readOnly` verdict. */
export const NcViewerRuleSchema = NcRuleSchema.extend({
  readOnly: z.boolean(),
})
export type NcViewerRule = z.infer<typeof NcViewerRuleSchema>
export const NcRulesAnswerSchema = z.object({
  rules: z.array(NcViewerRuleSchema),
})
export const NcRuleAnswerSchema = z.object({ rule: NcRuleSchema })
/** A write whose answer the app does not read (the rule it changed is re-read). */
export const NcAnySchema = z.unknown()
export const NcSuccessSchema = z.object({ success: z.literal(true) })

export type NcRuleFilter = 'all' | 'mine' | 'shared'

/** `mine` = editable by this person; `shared` = the global rules the server serves read-only. */
export function filterRules(
  rules: readonly NcViewerRule[],
  filter: NcRuleFilter,
  query: string,
): readonly NcViewerRule[] {
  const needle = query.trim().toLowerCase()
  return rules.filter((rule) => {
    if (filter === 'mine' && rule.readOnly) return false
    if (filter === 'shared' && !rule.readOnly) return false
    return needle === '' || rule.name.toLowerCase().includes(needle)
  })
}

/** Enabled first, then by name; a copy, the caller's array stays untouched. */
export function sortRules(rules: readonly NcViewerRule[]): readonly NcViewerRule[] {
  return [...rules].sort((a, b) => {
    const enabledDiff = Number(b.enabled) - Number(a.enabled)
    return enabledDiff !== 0 ? enabledDiff : a.name.localeCompare(b.name)
  })
}

/** Whether this person's own notifier is switched OFF for the rule (per-target opt-out). */
export function isOptedOut(rule: NcViewerRule, targetId: string): boolean {
  return rule.disabledTargetIds.includes(targetId)
}

/** The ids of the person's own notifiers a rule addresses. */
export function ownTargetsOf(rule: NcViewerRule, ownIds: readonly string[]): readonly string[] {
  return rule.targets.map((t) => t.targetId).filter((id) => ownIds.includes(id))
}

// ── The personal-rule draft (Save / Discard) ───────────────────────────────

export interface RuleDraft {
  readonly name: string
  readonly enabled: boolean
  /** Camera ids; empty = every camera. */
  readonly devices: readonly number[]
  /** Detection classes; empty = every class. */
  readonly classes: readonly string[]
  /** The person's own notifier ids the rule delivers to. */
  readonly targetIds: readonly string[]
  /** The conditions beyond cameras and classes (`nc-rule-conditions`). */
  readonly conditions: ConditionsDraft
  /** The notification and advanced sections (`nc-rule-extras`). */
  readonly extras: RuleExtras
}

export const EMPTY_DRAFT: RuleDraft = {
  name: '',
  enabled: true,
  devices: [],
  classes: [],
  targetIds: [],
  conditions: EMPTY_CONDITIONS,
  extras: EMPTY_EXTRAS,
}

export function draftFromRule(rule: NcViewerRule, ownIds: readonly string[]): RuleDraft {
  return {
    name: rule.name,
    enabled: rule.enabled,
    devices: rule.conditions.devices ?? [],
    classes: rule.conditions.classes ?? [],
    targetIds: ownTargetsOf(rule, ownIds),
    conditions: conditionsFromRule(rule.conditions),
    extras: extrasFromRule(rule),
  }
}

function sameSet<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x))
}

export function isDraftDirty(draft: RuleDraft, saved: RuleDraft): boolean {
  return (
    draft.name !== saved.name ||
    draft.enabled !== saved.enabled ||
    !sameSet(draft.devices, saved.devices) ||
    !sameSet(draft.classes, saved.classes) ||
    !sameSet(draft.targetIds, saved.targetIds) ||
    areConditionsDirty(draft.conditions, saved.conditions) ||
    areExtrasDirty(draft.extras, saved.extras)
  )
}

/** Why a draft cannot be saved; `null` when it can. A rule nobody receives is refused up front. */
export type DraftBlock = 'name' | 'targets' | 'window-days'
export function draftBlock(draft: RuleDraft, keepsForeignTargets: boolean): DraftBlock | null {
  if (draft.name.trim() === '') return 'name'
  if (draft.targetIds.length === 0 && !keepsForeignTargets) return 'targets'
  return extrasBlock(draft.extras)
}

export function toggled<T>(list: readonly T[], value: T): readonly T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

/** `conditions` for a draft: an absent key means "all" on this contract, so an empty list is omitted. */
function draftConditions(
  draft: RuleDraft,
  base: NcViewerRule['conditions'] | undefined,
): NcViewerRule['conditions'] {
  const { devices: _d, classes: _c, ...rest } = mergeConditions(base ?? {}, draft.conditions)
  return {
    ...rest,
    ...(draft.devices.length > 0 ? { devices: [...draft.devices] } : {}),
    ...(draft.classes.length > 0 ? { classes: [...draft.classes] } : {}),
  }
}

/** The `nc.createRule` payload: a detection rule delivered immediately to the chosen notifiers. */
export function buildCreateInput(draft: RuleDraft): {
  readonly rule: {
    readonly name: string
    readonly enabled: boolean
    readonly delivery: 'immediate'
    readonly conditions: NcViewerRule['conditions']
    readonly targets: readonly { readonly targetId: string }[]
  } & ReturnType<typeof extrasForCreate>
} {
  return {
    rule: {
      name: draft.name.trim(),
      enabled: draft.enabled,
      delivery: 'immediate',
      conditions: draftConditions(draft, undefined),
      targets: draft.targetIds.map((targetId) => ({ targetId })),
      ...extrasForCreate(draft.extras, draft.targetIds),
    },
  }
}

/**
 * The `nc.updateRule` payload. Targets that are not the person's own (an admin added them) are carried
 * over untouched: the editor only ever adds or removes the person's own notifiers. `conditions` is sent
 * whole, merged over the stored ones, because a patch that names a key REPLACES it.
 */
export function buildUpdateInput(
  rule: NcViewerRule,
  draft: RuleDraft,
  ownIds: readonly string[],
): {
  readonly ruleId: string
  readonly patch: {
    readonly name: string
    readonly enabled: boolean
    readonly conditions: NcViewerRule['conditions']
    readonly targets: readonly NcViewerRule['targets'][number][]
  } & ExtrasPatch['patch']
  readonly clear?: readonly NcRuleClearKey[]
} {
  const foreign = rule.targets.filter((t) => !ownIds.includes(t.targetId))
  const kept = rule.targets.filter((t) => draft.targetIds.includes(t.targetId))
  const added = draft.targetIds
    .filter((id) => !rule.targets.some((t) => t.targetId === id))
    .map((targetId) => ({ targetId }))
  const extras = extrasPatch(rule, draft.extras, ownIds)
  return {
    ruleId: rule.id,
    patch: {
      name: draft.name.trim(),
      enabled: draft.enabled,
      conditions: draftConditions(draft, rule.conditions),
      targets: [...foreign, ...kept.filter((t) => ownIds.includes(t.targetId)), ...added],
      ...extras.patch,
    },
    ...(extras.clear.length > 0 ? { clear: extras.clear } : {}),
  }
}

// ── The condition vocabulary (classes) ─────────────────────────────────────

export const NcConditionCatalogAnswerSchema = z
  .object({
    taxonomy: NcTaxonomySchema,
  })
  .passthrough()
export type NcTaxonomy = z.infer<typeof NcTaxonomySchema>

export interface ChoiceOption<T extends string | number> {
  readonly value: T
  readonly label: string
}

/** The detection classes a rule can name, from the SERVED taxonomy; empty until the hub answered. */
export function classOptions(taxonomy: NcTaxonomy | undefined): readonly ChoiceOption<string>[] {
  if (taxonomy === undefined) return []
  const seen = new Set<string>()
  const out: ChoiceOption<string>[] = []
  for (const entry of taxonomy.videoClasses) {
    if (seen.has(entry.kind)) continue
    seen.add(entry.kind)
    out.push({ value: entry.kind, label: entry.label })
  }
  return out
}

/** One camera of the `deviceManager.listAll` slim listing. */
export const NcCameraSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  isCamera: z.boolean().optional(),
})
export type NcCamera = z.infer<typeof NcCameraSchema>
export const NcCameraListSchema = z.array(NcCameraSchema)

/** Cameras only, by name. A hub that ignored the `isCamera` input still answers every device. */
export function cameraOptions(devices: readonly NcCamera[]): readonly ChoiceOption<number>[] {
  return devices
    .filter((d) => d.isCamera === true)
    .map((d) => ({ value: d.id, label: d.name }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

// ── Snooze ─────────────────────────────────────────────────────────────────

export type NcSnooze = z.infer<typeof NcSnoozeSchema>
export type NcSnoozeInput = z.infer<typeof NcSnoozeInputSchema>
export type NcSnoozeScope = NcSnoozeInput['scope']
export const NcSnoozesAnswerSchema = z.object({
  snoozes: z.array(NcSnoozeSchema),
})
export const NcSnoozeAnswerSchema = z.object({ snooze: NcSnoozeSchema })

/** The offered windows: the three the hub falls back to for a rule that names none. */
export const SNOOZE_DURATIONS: readonly {
  readonly minutes: number
  readonly labelKey: string
}[] = [
  { minutes: 10, labelKey: 'app.snooze.m10' },
  { minutes: 30, labelKey: 'app.snooze.m30' },
  { minutes: 60, labelKey: 'app.snooze.h1' },
]

export function isSnoozeActive(snooze: NcSnooze, nowMs: number): boolean {
  return nowMs >= snooze.startedAt && nowMs < snooze.expiresAt
}

/** Active windows first, then the most recently opened. */
export function sortSnoozes(snoozes: readonly NcSnooze[], nowMs: number): readonly NcSnooze[] {
  return [...snoozes].sort((a, b) => {
    const activeDiff = Number(isSnoozeActive(b, nowMs)) - Number(isSnoozeActive(a, nowMs))
    return activeDiff !== 0 ? activeDiff : b.startedAt - a.startedAt
  })
}

export interface RemainingLabel {
  readonly key: string
  readonly vars: Readonly<Record<string, number>>
}

/** How long is left, in the coarsest honest unit; a closed window says so, never a negative count. */
export function remainingLabel(snooze: NcSnooze, nowMs: number): RemainingLabel {
  const total = Math.max(0, Math.ceil((snooze.expiresAt - nowMs) / 60_000))
  if (total === 0) return { key: 'app.snooze.ended', vars: {} }
  if (total < 60) return { key: 'app.snooze.minutes', vars: { minutes: total } }
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  if (minutes === 0) return { key: 'app.snooze.hours', vars: { hours } }
  return { key: 'app.snooze.hoursMinutes', vars: { hours, minutes } }
}

export interface SnoozeDraft {
  readonly scope: NcSnoozeScope
  readonly ruleId: string | null
  readonly deviceId: number | null
  readonly durationMinutes: number
  /** Silence it for everyone (the hub checks the rule's `snoozeAllowGlobal`, or admin). */
  readonly global?: boolean
  /** Narrow the window to these classes; empty = every class. */
  readonly classes?: readonly string[]
}

/** The global window is offered to an admin, or on a rule that allows it; never on a camera or on everything. */
export function canOfferGlobal(input: {
  readonly scope: NcSnoozeScope
  readonly ruleAllowsGlobal: boolean
  readonly isAdmin: boolean
}): boolean {
  if (input.isAdmin) return true
  return input.scope === 'rule' && input.ruleAllowsGlobal
}

/** Add the class when absent, drop it when held. */
export function toggleClass(held: readonly string[], value: string): readonly string[] {
  return held.includes(value) ? held.filter((c) => c !== value) : [...held, value]
}

/** A scoped window with nothing to scope to matches NOTHING; the hub refuses it, so the button does first. */
export function isSnoozeComplete(draft: SnoozeDraft): boolean {
  if (draft.scope === 'rule') return draft.ruleId !== null
  if (draft.scope === 'device') return draft.deviceId !== null
  return true
}

/**
 * The `nc.createSnooze` payload. Every optional field is ABSENT unless chosen — absence carries meaning
 * on this contract (no classes = all, no `global` = personal) — and the id of a scope the draft is not
 * in is dropped rather than carried.
 */
export function buildSnoozeInput(draft: SnoozeDraft): {
  readonly snooze: NcSnoozeInput
} {
  return {
    snooze: {
      scope: draft.scope,
      ...(draft.scope === 'rule' && draft.ruleId !== null ? { ruleId: draft.ruleId } : {}),
      ...(draft.scope === 'device' && draft.deviceId !== null ? { deviceId: draft.deviceId } : {}),
      durationMinutes: draft.durationMinutes,
      ...(draft.global === true ? { global: true } : {}),
      ...(draft.classes !== undefined && draft.classes.length > 0
        ? { classes: [...draft.classes] }
        : {}),
    },
  }
}

// ── Notifiers (the person's own push devices) ──────────────────────────────

/** The record key the hub stamps with the owner's user id. */
export const NC_TARGET_OWNER_KEY = 'ownerUserId'
/** The addon whose instances are notifier targets. */
export const NOTIFIERS_ADDON_ID = 'notifiers'

export const NcTargetInstanceSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  enabled: z.boolean().optional(),
  formValues: z.record(z.string(), z.unknown()),
})
export type NcTargetInstance = z.infer<typeof NcTargetInstanceSchema>
export const NcTargetInstanceListSchema = z.array(NcTargetInstanceSchema)

/** Own rows only, failing closed: a row is the person's only when its owner key is their id. */
export function ownTargets(
  rows: readonly NcTargetInstance[],
  userId: string,
): readonly NcTargetInstance[] {
  return rows.filter((row) => row.formValues[NC_TARGET_OWNER_KEY] === userId)
}

// ── Errors ─────────────────────────────────────────────────────────────────

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// ── History: the person's own deliveries ───────────────────────────────────

export type NcHistoryEntry = z.infer<typeof NcHistoryEntrySchema>
/** `nc.listHistory`: only deliveries addressed to a notifier the caller owns, newest first. */
export const NcHistoryAnswerSchema = z.object({
  entries: z.array(NcHistoryEntrySchema),
})

/** How many rows one page asks for. */
export const HISTORY_PAGE_SIZE = 30

export type NcHistoryTone = 'success' | 'warning' | 'danger'

export function historyTone(status: NcHistoryEntry['status']): NcHistoryTone {
  if (status === 'sent') return 'success'
  if (status === 'dead') return 'danger'
  return 'warning'
}

/** The paging cursor of the next page: just older than the oldest row held, `undefined` with no rows. */
export function nextHistoryCursor(entries: readonly NcHistoryEntry[]): number | undefined {
  let oldest: number | undefined
  for (const e of entries) if (oldest === undefined || e.createdAt < oldest) oldest = e.createdAt
  return oldest === undefined ? undefined : oldest - 1
}

/** Append a page to what is held, without repeating a row the cursor overlap returned twice. */
export function appendHistory(
  held: readonly NcHistoryEntry[],
  page: readonly NcHistoryEntry[],
): readonly NcHistoryEntry[] {
  const seen = new Set(held.map((e) => e.id))
  return [...held, ...page.filter((e) => !seen.has(e.id))]
}

/** A full page means there may be more; a short one is the end. */
export function historyHasMore(page: readonly NcHistoryEntry[]): boolean {
  return page.length >= HISTORY_PAGE_SIZE
}
