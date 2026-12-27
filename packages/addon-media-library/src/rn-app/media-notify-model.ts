/**
 * media-notify-model — what the Notifications tab shows and what a choice on it changes. No React here.
 *
 * A row is one kind of notification as Media's rule source declares it: this file names no kind and no
 * setting of one. A person has one rule per kind; a rule nobody saved yet is off and sends nowhere.
 *
 * The hour and the phones are asked once for every kind, and each rule keeps its own copy. So they are
 * read out of the SAVED rules: one value when these agree, "mixed" when they do not. A rule that was
 * never saved has no say, and takes the shared values the first time it is saved.
 */
import type {
  AppRule,
  AppRuleKind,
  AppRulesState,
  AppRuleTargetOption,
  RuleConfig,
  SourceRule,
} from '@dominevo/viewer-kit'
import { isRecord, minuteOf, withMinute, type RawValue } from './media-notify-times.js'

export const NOTIFY_ADDON_ID = 'media-library'

const TARGET_FIELD = 'notification-target-multiselect'

/** `unread`: the hub could not say, which is never drawn as "off". */
export type NotifyStatus = 'on' | 'off' | 'unread'

export interface NotifyRow {
  readonly kind: AppRuleKind
  /** `null`: there is none, or it could not be read (`status` tells them apart). */
  readonly rule: AppRule | null
  readonly status: NotifyStatus
  /** The setting that holds when it is sent; `null` for a kind that is sent when something happens. */
  readonly timeField: string | null
  readonly targetField: string | null
  /** It has more to set than where it is sent. */
  readonly opens: boolean
}

export type NotifyView =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  | { readonly status: 'absent' }
  | {
      readonly status: 'ready'
      readonly rows: readonly NotifyRow[]
      /** Something of the last read is missing: a kind, a rule, or the read itself. */
      readonly incomplete: boolean
    }

export type SharedHour =
  | { readonly kind: 'same'; readonly minute: number }
  | { readonly kind: 'mixed' | 'none' }

/** The person's own phones that can receive; `null`: not known. */
export type OwnPhones = readonly string[] | null

/**
 * `default`: nobody chose yet, so a notification that is switched on goes to every phone of the person.
 * `unread`: the same, and which phones they are is not known.
 */
export type SharedPhones =
  | { readonly kind: 'default' | 'chosen'; readonly ids: readonly string[] }
  | { readonly kind: 'mixed' }
  | { readonly kind: 'unread' }

/** One rule to save: only the settings that change. */
export interface RuleChange {
  readonly row: NotifyRow
  readonly config: RuleConfig
}

// ---- what the source declares ----

function fieldsIn(nodes: unknown): readonly RawValue[] {
  if (!Array.isArray(nodes)) return []
  return nodes
    .filter(isRecord)
    .flatMap((node) => ('fields' in node ? fieldsIn(node['fields']) : [node]))
}

const keyOf = (field: RawValue | undefined): string | null =>
  typeof field?.['key'] === 'string' ? field['key'] : null

function declared(kind: AppRuleKind): Pick<NotifyRow, 'timeField' | 'targetField' | 'opens'> {
  const fields = fieldsIn(kind.form['sections'])
  const isTarget = (field: RawValue): boolean =>
    field['type'] === TARGET_FIELD ||
    kind.targetFields?.some((key) => key === field['key']) === true
  return {
    timeField: keyOf(
      fields.find((field) => field['type'] === 'schedule' && field['mode'] === 'times'),
    ),
    targetField: keyOf(fields.find(isTarget)) ?? kind.targetFields?.[0] ?? null,
    opens: fields.some((field) => !isTarget(field)),
  }
}

/** Only what belongs to one person, once: the rules of the house are not on this page. */
const isPersonal = (kind: AppRuleKind): boolean =>
  kind.level === 'personal' && kind.cardinality === 'one-per-person'

/** `userId`: who is signed in, `null` until it is known. */
export function notifyViewOf(state: AppRulesState, userId: string | null): NotifyView {
  if (state.status !== 'ready') return { status: state.status }
  const source = state.sources.find(({ addonId }) => addonId === NOTIFY_ADDON_ID)
  if (source === undefined) return { status: 'absent' }
  const isPartial = source.status !== 'ok'
  const kinds = source.kinds.filter(isPersonal)
  if (source.status === 'unavailable' || (isPartial && kinds.length === 0))
    return { status: 'failed' }
  if (kinds.length === 0) return { status: 'absent' }
  const personal = state.rules.filter(
    ({ addonId, ownerUserId }) => addonId === NOTIFY_ADDON_ID && ownerUserId !== null,
  )
  const owners = new Set(personal.map(({ ownerUserId }) => ownerUserId))
  // Rules of more than one person came, and which are mine is not known yet: none is shown.
  if (userId === null && owners.size > 1) return { status: 'pending' }
  const mine = personal.filter(({ ownerUserId }) => userId === null || ownerUserId === userId)
  const rows = kinds.map((kind): NotifyRow => {
    const rule = mine.find(({ kindId }) => kindId === kind.kindId) ?? null
    // A rule that is always there and is not in the list was left out of it.
    const isUnread = rule === null && (isPartial || !kind.canCreate)
    const status = isUnread ? 'unread' : rule?.enabled === true ? 'on' : 'off'
    return { kind, rule, status, ...declared(kind) }
  })
  return { status: 'ready', rows, incomplete: isPartial || state.refreshFailed }
}

// ---- the shared hour and phones ----

const isSaved = ({ rule }: NotifyRow): boolean => rule !== null && rule.rev > 0
const canChange = ({ rule, status }: NotifyRow): boolean =>
  status !== 'unread' && rule?.readOnly !== true

function setting({ kind, rule }: NotifyRow, field: string | null): unknown {
  return field === null ? undefined : (rule?.config ?? kind.defaults)[field]
}

const minuteOfRow = (row: NotifyRow): number | null => minuteOf(setting(row, row.timeField))

/** Where a row sends; `null`: somewhere that is not a list of destinations. */
export function targetIdsOf({ rule }: NotifyRow): readonly string[] | null {
  if (rule === null) return []
  return rule.targets.kind === 'ids' ? rule.targets.ids : null
}

export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  const held = new Set(a)
  return held.size === new Set(b).size && b.every((id) => held.has(id))
}

/** The saved ones, or all of them while none is saved. */
function speaking(rows: readonly NotifyRow[]): readonly NotifyRow[] {
  const readable = rows.filter(({ status }) => status !== 'unread')
  const saved = readable.filter(isSaved)
  return saved.length > 0 ? saved : readable
}

const timed = (rows: readonly NotifyRow[]): readonly NotifyRow[] =>
  rows.filter(({ timeField }) => timeField !== null)

export function sharedHour(rows: readonly NotifyRow[]): SharedHour {
  const minutes = speaking(timed(rows)).map(minuteOfRow)
  const [first] = minutes
  if (first === undefined) return { kind: 'none' }
  return first !== null && minutes.every((minute) => minute === first)
    ? { kind: 'same', minute: first }
    : { kind: 'mixed' }
}

/** The hour of each notification that has one, for when they differ. */
export function hoursOf(
  rows: readonly NotifyRow[],
): readonly { readonly label: string; readonly minute: number }[] {
  return speaking(timed(rows)).flatMap((row) => {
    const minute = minuteOfRow(row)
    return minute === null ? [] : [{ label: row.kind.label, minute }]
  })
}

export function sharedPhones(rows: readonly NotifyRow[], own: OwnPhones): SharedPhones {
  const saved = rows.filter((row) => row.targetField !== null && isSaved(row))
  // One that is off and was never given a phone has nothing to say.
  const chosen = saved
    .filter((row) => row.status === 'on' || targetIdsOf(row)?.length !== 0)
    .map(targetIdsOf)
  const [first] = chosen
  if (first === undefined) {
    if (saved.length > 0) return { kind: 'chosen', ids: [] }
    return own === null ? { kind: 'unread' } : { kind: 'default', ids: own }
  }
  return first !== null && chosen.every((ids) => ids !== null && sameIds(ids, first))
    ? { kind: 'chosen', ids: first }
    : { kind: 'mixed' }
}

/** The person's own phones among the destinations; one that is switched off receives nothing. */
export function ownPhonesOf(
  options: readonly AppRuleTargetOption[] | null,
  mine: ReadonlySet<string> | null,
): OwnPhones {
  if (options === null || mine === null) return null
  return options.filter(({ id, enabled }) => mine.has(id) && enabled !== false).map(({ id }) => id)
}

// ---- what a choice changes ----

/** What a rule takes of the shared values: its first phones, and the hour if it was never saved. */
function taken(row: NotifyRow, hour: SharedHour, phones: SharedPhones): RuleConfig {
  const { targetField, timeField } = row
  const ids = 'ids' in phones ? phones.ids : []
  const takesPhones = targetField !== null && targetIdsOf(row)?.length === 0 && ids.length > 0
  const takesHour =
    timeField !== null && !isSaved(row) && hour.kind === 'same' && minuteOfRow(row) !== hour.minute
  const schedule = takesHour ? withMinute(setting(row, timeField), hour.minute) : null
  return {
    ...(takesPhones ? { [targetField]: ids } : {}),
    ...(timeField !== null && schedule !== null ? { [timeField]: schedule } : {}),
  }
}

const needsPhones = (row: NotifyRow, phones: SharedPhones): boolean =>
  phones.kind === 'unread' && row.targetField !== null && targetIdsOf(row)?.length === 0

/** Switching one on. `null`: it would go nowhere, because which phones the person has is not known. */
export function switchedOn(
  row: NotifyRow,
  hour: SharedHour,
  phones: SharedPhones,
): RuleChange | null {
  return needsPhones(row, phones) ? null : { row, config: taken(row, hour, phones) }
}

/** The rule its sheet opens on: one that was never saved shows what it would take. */
export function openedRule(
  row: NotifyRow,
  hour: SharedHour,
  phones: SharedPhones,
): { readonly rule: SourceRule | null; readonly first: RuleConfig } {
  const { rule, targetField } = row
  if (rule === null || isSaved(row)) return { rule, first: {} }
  const first = taken(row, hour, phones)
  if (Object.keys(first).length === 0) return { rule, first }
  // What the hub said of its destinations is about none of these.
  const { knownTargets: _known, ...rest } = rule
  const takesPhones = targetField !== null && targetField in first && 'ids' in phones
  return {
    first,
    rule: {
      ...(takesPhones ? rest : rule),
      config: { ...rule.config, ...first },
      ...(takesPhones ? { targets: { kind: 'ids', ids: phones.ids } } : {}),
    },
  }
}

export interface HourChanges {
  readonly changes: readonly RuleChange[]
  /** Their schedule is more than one hour: it is changed in their own sheet. */
  readonly leftOut: readonly NotifyRow[]
}

/** The new hour for every notification that has one. `null`: see {@link switchedOn}. */
export function hourChanges(
  rows: readonly NotifyRow[],
  minute: number,
  phones: SharedPhones,
): HourChanges | null {
  const affected = speaking(timed(rows)).filter(
    (row) => canChange(row) && minuteOfRow(row) !== minute,
  )
  if (affected.some((row) => !isSaved(row) && needsPhones(row, phones))) return null
  const read = affected.map((row) => ({
    row,
    schedule: withMinute(setting(row, row.timeField), minute),
  }))
  return {
    changes: read.flatMap(({ row, schedule }) => {
      if (row.timeField === null || schedule === null) return []
      const first = isSaved(row) ? {} : taken(row, { kind: 'none' }, phones)
      return [{ row, config: { ...first, [row.timeField]: schedule } }]
    }),
    leftOut: read.flatMap(({ row, schedule }) => (schedule === null ? [row] : [])),
  }
}

/** The new phones for every notification that is sent to some. None is a choice too. */
export function phoneChanges(
  rows: readonly NotifyRow[],
  ids: readonly string[],
): readonly RuleChange[] {
  return speaking(rows).flatMap((row) => {
    const held = targetIdsOf(row)
    const isSame = isSaved(row) && held !== null && sameIds(held, ids)
    if (row.targetField === null || !canChange(row) || isSame) return []
    return [{ row, config: { [row.targetField]: ids } }]
  })
}
