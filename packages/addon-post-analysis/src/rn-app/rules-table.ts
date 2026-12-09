/**
 * rules-table — the Rules section as ONE headless table: every rule the caller may see, whichever kind it
 * is (an event rule of any family, a timelapse, a digest). Pure: no React, no host module. The tab hands
 * the definition to `useDataTable` and the kit's `DataList` draws it.
 *
 * Two facts the old per-kind cards got wrong live here:
 *  - a CAMERA is shown only for a rule whose events come from cameras (detection, sound, occupancy,
 *    timelapse). Any other rule shows its SOURCE instead (the addon or event family that raises it) —
 *    never an empty "all cameras" field;
 *  - the kinds the Kind filter offers are the registry's (`NC_RULE_KIND_SPECS`) plus the two families
 *    that are not event rules, not a list kept here.
 */
import type { TableDefinition, TableSortState } from '@dominevo/ui-library/headless'
import { NC_RULE_KIND_SPECS, isSystemRuleKind, ruleKindOf } from '@dominevo/types/client'
import { isOptedOut, ownTargetsOf, type NcViewerRule } from './nc-model.js'

/** A rule kind the table lists: an event kind of the registry, or one of the two other families. */
export type RuleKindId = string

export type RuleFamily = 'event' | 'timelapse' | 'summary'

/** What a non-camera rule is raised by. `id` is the filter value; `label` is plain text or a kind key. */
export interface RuleSource {
  readonly id: string
  /** `addon`: the addon id, humanised in `label`. `family`: a rule kind, its label is a translation key. */
  readonly origin: 'addon' | 'family'
  readonly label: string
  /** An icon-catalog key. */
  readonly icon: string
}

export interface RuleRow {
  readonly key: string
  readonly family: RuleFamily
  readonly ruleId: string
  readonly name: string
  readonly enabled: boolean
  readonly readOnly: boolean
  readonly global: boolean
  readonly kind: RuleKindId
  /** The camera ids of a CAMERA rule; `null` = this rule has nothing to do with cameras. */
  readonly cameraIds: readonly number[] | null
  /** The sources of a rule that is not about cameras; empty for a camera rule. */
  readonly sources: readonly RuleSource[]
  readonly classCount: number
  readonly targetIds: readonly string[]
  /** The caller's OWN notifiers this event rule addresses (the per-target "Notify me" opt-out acts on these). */
  readonly ownTargetIds: readonly string[]
  /** The subset of `ownTargetIds` the caller has switched OFF for this rule. */
  readonly ownOptedOut: readonly string[]
  /** Epoch-ms of the last delivery / generation; absent = never. */
  readonly lastFiredAt: number | undefined
  /** The rule as stored, for Duplicate: the hub re-parses it, so a server-stamped field is dropped there. */
  readonly stored: Readonly<Record<string, unknown>>
}

/** A global rule that reaches the caller: its switch is the caller's own opt-out ("Notify me"), never the rule's. */
export function isNotifyMeRow(row: RuleRow): boolean {
  return row.readOnly && row.ownTargetIds.length > 0
}

/** Whether the caller still receives this rule on at least one of their own notifiers. */
export function isNotifying(row: RuleRow): boolean {
  return row.ownTargetIds.some((id) => !row.ownOptedOut.includes(id))
}

/** The value the row's switch shows: "Notify me" on a global row, the rule's own state otherwise. */
export function switchValue(row: RuleRow): boolean {
  return isNotifyMeRow(row) ? isNotifying(row) : row.enabled
}

export const RULE_KIND_TIMELAPSE = 'timelapse'
export const RULE_KIND_SUMMARY = 'summary'

/** Kinds whose events come from cameras. */
const CAMERA_KINDS: ReadonlySet<string> = new Set(['detection', 'sound', 'occupancy'])

export const KIND_ICONS: Readonly<Record<string, string>> = {
  detection: 'eye',
  sensor: 'activity',
  sound: 'volume-2',
  occupancy: 'users',
  'device-events': 'cpu',
  system: 'settings',
  alarm: 'bell',
  mixed: 'bell',
  [RULE_KIND_TIMELAPSE]: 'film',
  [RULE_KIND_SUMMARY]: 'list',
}
const ADDON_ICON = 'puzzle'

export function kindIcon(kind: RuleKindId): string {
  return KIND_ICONS[kind] ?? 'bell'
}

/** `series-scraper` → `Series scraper`; an id the registry does not name still reads as words. */
export function humaniseAddonId(id: string): string {
  const words = id
    .replace(/^addon-/, '')
    .split(/[-_]+/)
    .filter((w) => w !== '')
  const text = words.join(' ')
  return text === '' ? id : text.charAt(0).toUpperCase() + text.slice(1)
}

function sourcesOfEventRule(rule: NcViewerRule, kind: RuleKindId): readonly RuleSource[] {
  const qualified = rule.conditions.systemEvent?.addonEventKinds ?? []
  const addonIds = [
    ...new Set(qualified.map((q) => q.split('/')[0] ?? q).filter((id) => id !== '')),
  ]
  if (addonIds.length > 0) {
    return addonIds.map((id) => ({
      id: `addon:${id}`,
      origin: 'addon' as const,
      label: humaniseAddonId(id),
      icon: ADDON_ICON,
    }))
  }
  return [
    { id: `family:${kind}`, origin: 'family', label: kindLabelKey(kind), icon: kindIcon(kind) },
  ]
}

export function kindLabelKey(kind: RuleKindId): string {
  return kind === RULE_KIND_TIMELAPSE || kind === RULE_KIND_SUMMARY
    ? `app.rules.kind.${kind}`
    : `v2.nc.rules.kind.${kind}`
}

interface OwnedTargets {
  readonly ownerUserId?: string | undefined
  readonly targets: readonly { readonly targetId: string }[]
}

/** What a timelapse row reads of `NcViewerTimelapseRule` (structural: the wire type satisfies it). */
export interface TimelapseRuleLike extends OwnedTargets {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly readOnly: boolean
  readonly deviceIds: readonly number[]
  readonly lastGeneratedAt?: number | undefined
}

/** What a digest row reads of `NcViewerSummaryRule`. */
export interface SummaryRuleLike extends OwnedTargets {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly readOnly: boolean
  readonly generatedAt?: number | undefined
}

function eventRow(rule: NcViewerRule, ownIds: readonly string[]): RuleRow {
  const own = ownTargetsOf(rule, ownIds)
  const kind = ruleKindOf(rule)
  const camera = CAMERA_KINDS.has(kind)
  return {
    key: `event:${rule.id}`,
    family: 'event',
    ruleId: rule.id,
    name: rule.name,
    enabled: rule.enabled,
    readOnly: rule.readOnly,
    global: rule.ownerUserId === undefined,
    kind,
    cameraIds: camera ? (rule.conditions.devices ?? []) : null,
    sources: camera ? [] : sourcesOfEventRule(rule, kind),
    classCount: rule.conditions.classes?.length ?? 0,
    targetIds: rule.targets.map((t) => t.targetId),
    ownTargetIds: own,
    ownOptedOut: own.filter((id) => isOptedOut(rule, id)),
    lastFiredAt: undefined,
    stored: { ...rule },
  }
}

function targetIdsOf(rule: OwnedTargets): readonly string[] {
  return rule.targets.map((t) => t.targetId)
}

function timelapseRow(rule: TimelapseRuleLike): RuleRow {
  return {
    key: `timelapse:${rule.id}`,
    family: 'timelapse',
    ruleId: rule.id,
    name: rule.name,
    enabled: rule.enabled,
    readOnly: rule.readOnly,
    global: rule.ownerUserId === undefined,
    kind: RULE_KIND_TIMELAPSE,
    cameraIds: rule.deviceIds,
    sources: [],
    classCount: 0,
    targetIds: targetIdsOf(rule),
    ownTargetIds: [],
    ownOptedOut: [],
    lastFiredAt: rule.lastGeneratedAt,
    stored: { ...rule },
  }
}

function summaryRow(rule: SummaryRuleLike): RuleRow {
  return {
    key: `summary:${rule.id}`,
    family: 'summary',
    ruleId: rule.id,
    name: rule.name,
    enabled: rule.enabled,
    readOnly: rule.readOnly,
    global: rule.ownerUserId === undefined,
    kind: RULE_KIND_SUMMARY,
    cameraIds: null,
    sources: [
      {
        id: `family:${RULE_KIND_SUMMARY}`,
        origin: 'family',
        label: kindLabelKey(RULE_KIND_SUMMARY),
        icon: kindIcon(RULE_KIND_SUMMARY),
      },
    ],
    classCount: 0,
    targetIds: targetIdsOf(rule),
    ownTargetIds: [],
    ownOptedOut: [],
    lastFiredAt: rule.generatedAt,
    stored: { ...rule },
  }
}

export interface RuleSets {
  readonly events: readonly NcViewerRule[]
  readonly timelapse: readonly TimelapseRuleLike[]
  readonly summary: readonly SummaryRuleLike[]
}

/** One row per rule of every kind. */
export function buildRuleRows(sets: RuleSets, ownIds: readonly string[] = []): readonly RuleRow[] {
  return [
    ...sets.events.map((rule) => eventRow(rule, ownIds)),
    ...sets.timelapse.map(timelapseRow),
    ...sets.summary.map(summaryRow),
  ]
}

/**
 * The kinds the Kind filter offers: one per kind of the registry, then the two families that are not event
 * rules. `mixed` (a rule that must be recreated) and, for a non-admin, the system families are listed only
 * when a row of that kind exists — nobody can author them, so an empty chip would be a dead end.
 */
export function kindOptions(rows: readonly RuleRow[], isAdmin: boolean): readonly RuleKindId[] {
  const present = new Set(rows.map((r) => r.kind))
  const fromRegistry = NC_RULE_KIND_SPECS.map((s) => s.kind).filter((kind) => {
    if (present.has(kind)) return true
    if (kind === 'mixed') return false
    return isAdmin || !isSystemRuleKind(kind)
  })
  return [...fromRegistry, RULE_KIND_TIMELAPSE, RULE_KIND_SUMMARY]
}

export const RULE_FILTER_KIND = 'kind'
export const RULE_FILTER_STATE = 'state'
export const RULE_FILTER_TARGET = 'target'
export const RULE_FILTER_SCOPE = 'scope'
export const RULE_STATE_ON = 'on'
export const RULE_STATE_OFF = 'off'

/** The Scope filter value of a camera (a source's own id never starts with this). */
export const RULE_SCOPE_CAMERA_PREFIX = 'camera:'
export function ruleCameraScope(id: number): string {
  return `${RULE_SCOPE_CAMERA_PREFIX}${String(id)}`
}

export const RULE_FILTER_OWNER = 'owner'

export const RULE_OWNER_MINE = 'mine'
export const RULE_OWNER_GLOBAL = 'global'

export const RULE_DEFAULT_SORT: TableSortState = { columnKey: 'name', dir: 'asc' }

export interface RuleTableLabels {
  readonly name: string
  readonly on: string
  readonly kind: string
  readonly scope: string
  readonly targets: string
  readonly owner: string
  readonly lastFired: string
  readonly filterKind: string
  readonly filterState: string
  readonly filterTarget: string
  readonly filterScope: string
  readonly filterOwner: string
  /** The translated kind name. */
  readonly kindName: (kind: RuleKindId) => string
  /** The "N cameras" / source text of the scope column. */
  readonly scopeText: (row: RuleRow) => string
  readonly targetsText: (count: number) => string
}

export interface RuleTableOptions {
  readonly isAdmin: boolean
  readonly kinds: readonly RuleKindId[]
}

/** The definition: Name is the primary column, On and the actions are the two kept ones. */
export function buildRuleTable(
  labels: RuleTableLabels,
  options: RuleTableOptions,
): TableDefinition<RuleRow> {
  return {
    rowKey: (row) => row.key,
    defaultSort: RULE_DEFAULT_SORT,
    searchFields: [
      { id: 'name', text: (row) => row.name },
      { id: 'scope', text: (row) => labels.scopeText(row) },
    ],
    columns: [
      {
        id: 'name',
        label: labels.name,
        mobile: 'primary',
        sortable: true,
        text: (row) => row.name,
        value: (row) => row.name.toLowerCase(),
      },
      {
        id: 'on',
        label: labels.on,
        mobile: 'keep',
        sortable: true,
        value: (row) => (row.enabled ? 0 : 1),
        text: () => null,
      },
      {
        id: 'kind',
        label: labels.kind,
        mobile: 'detail',
        sortable: true,
        value: (row) => labels.kindName(row.kind).toLowerCase(),
        text: (row) => labels.kindName(row.kind),
      },
      {
        id: 'scope',
        label: labels.scope,
        mobile: 'detail',
        value: (row) => labels.scopeText(row).toLowerCase(),
        // A non-camera rule shows its source as a badge, never a camera field.
        text: (row) => (row.cameraIds === null ? null : labels.scopeText(row)),
      },
      {
        id: 'targets',
        label: labels.targets,
        mobile: 'detail',
        value: (row) => row.targetIds.length,
        text: (row) => labels.targetsText(row.targetIds.length),
      },
      {
        id: 'owner',
        label: labels.owner,
        mobile: 'hidden',
        sortable: options.isAdmin,
        value: (row) => (row.global ? 0 : 1),
        text: () => null,
      },
      {
        id: 'lastFired',
        label: labels.lastFired,
        mobile: 'hidden',
        sortable: true,
        value: (row) => row.lastFiredAt ?? null,
        text: () => null,
      },
    ],
    filters: [
      {
        id: RULE_FILTER_KIND,
        kind: 'enum',
        label: labels.filterKind,
        values: (row) => [row.kind],
        options: options.kinds,
      },
      {
        id: RULE_FILTER_STATE,
        kind: 'enum',
        label: labels.filterState,
        values: (row) => [row.enabled ? RULE_STATE_ON : RULE_STATE_OFF],
        options: [RULE_STATE_ON, RULE_STATE_OFF],
      },
      {
        id: RULE_FILTER_TARGET,
        kind: 'enum',
        label: labels.filterTarget,
        values: (row) => row.targetIds,
      },
      {
        // One Scope: the cameras a camera rule watches, or the source a non-camera rule is raised by.
        id: RULE_FILTER_SCOPE,
        kind: 'enum',
        label: labels.filterScope,
        values: (row) =>
          row.cameraIds === null
            ? row.sources.map((s) => s.id)
            : row.cameraIds.map(ruleCameraScope),
      },
      ...(options.isAdmin
        ? [
            {
              id: RULE_FILTER_OWNER,
              kind: 'enum' as const,
              label: labels.filterOwner,
              values: (row: RuleRow) => [row.global ? RULE_OWNER_GLOBAL : RULE_OWNER_MINE],
              options: [RULE_OWNER_MINE, RULE_OWNER_GLOBAL],
            },
          ]
        : []),
    ],
  }
}

/** Stamped by the hub; a duplicate is a NEW rule, so none of them travels. */
const SERVER_STAMPED = [
  'id',
  'createdBy',
  'createdAt',
  'updatedAt',
  'ownerUserId',
  'readOnly',
  'disabledTargetIds',
  'lastGeneratedAt',
  'generatedAt',
] as const

/** The create payload of a duplicate: the stored rule, a new name, nothing the hub stamps. */
export function duplicateInput(
  stored: Readonly<Record<string, unknown>>,
  name: string,
): Readonly<Record<string, unknown>> {
  const copy: Record<string, unknown> = { ...stored, name }
  for (const key of SERVER_STAMPED) delete copy[key]
  return copy
}

/**
 * The text of a plain column in the wide (columns) layout. The kit draws `text`, else `value`, else an
 * EMPTY cell for a column with no `cell`, so every plain column of the display list takes its text here.
 * A rule that has not fired shows a dash, never a blank.
 */
export function ruleColumnText(
  labels: RuleTableLabels,
  columnId: 'name' | 'kind' | 'targets' | 'lastFired',
  row: RuleRow,
  language?: string,
): string {
  switch (columnId) {
    case 'name':
      return row.name
    case 'kind':
      return labels.kindName(row.kind)
    case 'targets':
      return labels.targetsText(row.targetIds.length)
    case 'lastFired':
      return row.lastFiredAt === undefined || row.lastFiredAt === 0
        ? '\u2014'
        : new Date(row.lastFiredAt).toLocaleDateString(language)
  }
}
