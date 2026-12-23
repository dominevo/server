/**
 * nc-model — the Notifications app's pure half: which sections a person sees, how the rule list reads,
 * the personal-rule draft and the wire payloads it produces, the snooze arithmetic and the notifier
 * rows. No React, no host module: the wording, the arithmetic and the WIRE SHAPE are unit-tested in
 * the node environment. Every shape is a zod schema of the cap types, read through `z.infer`.
 */
import { z } from 'zod'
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

export type NcSectionId = 'history' | 'groups' | 'rules' | 'settings'

export interface NcSection {
  readonly id: NcSectionId
  /** i18n key of the tab label. */
  readonly labelKey: string
  /** Glyph of the viewer's icon catalog the section bar draws. */
  readonly icon: string
  /** The lowest role that sees it; an admin section is a row here with `minRole: 'admin'`. */
  readonly minRole: NcRole
}

/** History · Groups · Rules · Settings (planning#1426). */
export const NC_SECTIONS: readonly NcSection[] = [
  { id: 'history', labelKey: 'app.sections.history', icon: 'scroll-text', minRole: 'user' },
  { id: 'groups', labelKey: 'app.sections.groups', icon: 'users', minRole: 'user' },
  { id: 'rules', labelKey: 'app.sections.rules', icon: 'bell', minRole: 'user' },
  { id: 'settings', labelKey: 'app.sections.settings', icon: 'settings', minRole: 'user' },
]

/** The id the viewer's `AppSections` reserves for its own Settings entry; it DROPS a section that uses it (and throws in development). */
export const KIT_RESERVED_SECTION_ID = 'settings'

/** The id the kit is handed for a section: Settings is renamed, every other id is the kit id as is. */
export function kitSectionId(id: NcSectionId): string {
  return id === 'settings' ? 'nc-settings' : id
}

/** The sections a role sees, in order. The server gates every action regardless; this only hides. */
export function sectionsFor(role: NcRole): readonly NcSection[] {
  return NC_SECTIONS.filter((s) => s.minRole === 'user' || role === 'admin')
}

// ── Settings: the drill-in pages of the Settings section ─────────────────────

export type NcSettingsPageId = 'phone' | 'targets' | 'snooze' | 'alarm' | 'deliveries' | 'exports'

export interface NcSettingsPage {
  readonly id: NcSettingsPageId
  readonly labelKey: string
  readonly icon: string
  readonly minRole: NcRole
  /** Needs a viewer that carries the host API 10 phone hooks. */
  readonly needsPhone: boolean
}

export const NC_SETTINGS_PAGES: readonly NcSettingsPage[] = [
  {
    id: 'phone',
    labelKey: 'app.settings.phone',
    icon: 'smartphone',
    minRole: 'user',
    needsPhone: true,
  },
  {
    id: 'targets',
    labelKey: 'app.sections.targets',
    icon: 'monitor',
    minRole: 'user',
    needsPhone: false,
  },
  {
    id: 'snooze',
    labelKey: 'app.sections.snooze',
    icon: 'calendar',
    minRole: 'user',
    needsPhone: false,
  },
  {
    id: 'alarm',
    labelKey: 'app.settings.alarm',
    icon: 'siren',
    minRole: 'admin',
    needsPhone: false,
  },
  {
    id: 'deliveries',
    labelKey: 'app.settings.deliveries',
    icon: 'scroll-text',
    minRole: 'admin',
    needsPhone: false,
  },
  {
    id: 'exports',
    labelKey: 'app.settings.exports',
    icon: 'film',
    minRole: 'admin',
    needsPhone: false,
  },
]

/** The Settings rows a person sees: admin pages by role, "This phone" only when the viewer can serve it. */
export function settingsPagesFor(role: NcRole, phone: boolean): readonly NcSettingsPage[] {
  return NC_SETTINGS_PAGES.filter(
    (p) => (p.minRole === 'user' || role === 'admin') && (phone || !p.needsPhone),
  )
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
export type NcRulesAnswer = z.infer<typeof NcRulesAnswerSchema>
/** A write whose answer the app does not read (the rule it changed is re-read). */
export const NcAnySchema = z.unknown()
export const NcSuccessSchema = z.object({ success: z.literal(true) })

/** Whether this person's own notifier is switched OFF for the rule (per-target opt-out). */
export function isOptedOut(rule: NcViewerRule, targetId: string): boolean {
  return rule.disabledTargetIds.includes(targetId)
}

/** The ids of the person's own notifiers a rule addresses. */
export function ownTargetsOf(rule: NcViewerRule, ownIds: readonly string[]): readonly string[] {
  return rule.targets.map((t) => t.targetId).filter((id) => ownIds.includes(id))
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
export function remainingLabel(snooze: Pick<NcSnooze, 'expiresAt'>, nowMs: number): RemainingLabel {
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
/** The notification groups' addon and instance kind (`NOTIFIER_GROUP_ADDON_ID` / `NOTIFIER_GROUP_KIND` of `@dominevo/types`, which the app bundle cannot import whole). */
export const NOTIFIER_GROUP_ADDON_ID = 'core-notifier'
export const NOTIFIER_GROUP_KIND = 'group'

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
  /** The hub's scan hit its bound before the page filled: older rows may exist. */
  truncated: z.boolean().optional(),
  /** With `truncated`: the `until` to page on, since the rows scanned past the last entry matched nothing. */
  resumeUntil: z.number().optional(),
})

/** How many rows one page asks for. */
export const HISTORY_PAGE_SIZE = 30

export type NcHistoryTone = 'success' | 'warning' | 'danger'

export function historyTone(status: NcHistoryEntry['status']): NcHistoryTone {
  if (status === 'sent') return 'success'
  if (status === 'dead') return 'danger'
  return 'warning'
}

/** The paging cursor: the oldest row held, as the hub orders it (a shared millisecond is broken by id). */
export interface NcHistoryCursor {
  readonly until: number
  readonly untilId: string
}

/** The cursor of the next page, `undefined` with no rows. Rows of the same millisecond are not skipped. */
export function nextHistoryCursor(entries: readonly NcHistoryEntry[]): NcHistoryCursor | undefined {
  let oldest: NcHistoryEntry | undefined
  for (const e of entries) {
    if (
      oldest === undefined ||
      e.createdAt < oldest.createdAt ||
      (e.createdAt === oldest.createdAt && e.id < oldest.id)
    ) {
      oldest = e
    }
  }
  return oldest === undefined ? undefined : { until: oldest.createdAt, untilId: oldest.id }
}

/** Append a page to what is held, without repeating a row the cursor overlap returned twice. */
export function appendHistory(
  held: readonly NcHistoryEntry[],
  page: readonly NcHistoryEntry[],
): readonly NcHistoryEntry[] {
  const seen = new Set(held.map((e) => e.id))
  return [...held, ...page.filter((e) => !seen.has(e.id))]
}

/** A full page means there may be more; a short one is the end, unless the hub says its scan was cut. */
export function historyHasMore(page: readonly NcHistoryEntry[], truncated = false): boolean {
  return truncated || page.length >= HISTORY_PAGE_SIZE
}

/**
 * The name of a target id: an own notifier, else `fallback`. A name that is not known yet (loading, failed) is the
 * fallback shown today, never an empty or a "removed" one.
 */
export function targetNameOf(
  id: string,
  notifiers: readonly { readonly id: string; readonly name: string }[],
  fallback: string,
): string {
  return notifiers.find((n) => n.id === id)?.name ?? fallback
}
