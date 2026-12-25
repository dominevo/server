/**
 * Which notification targets a rule may use, and which ones a `config` names. One gate for every
 * addon's rules: the choices a form is offered and what a save accepts are the same set.
 *
 * The check does not trust the addon to say where its targets are: it reads the form's target
 * fields AND looks for the id of any known target anywhere in the config. What a reader of a house
 * rule must not be told is found the same way.
 */
import {
  RuleKindSchema,
  type AppRuleKnownTarget,
  type AppRuleTargetOption,
  type AppRuleTargets,
  type CapCaller,
  type NotificationTargetRef,
  type NotificationTargetsRead,
  type RuleKind,
} from '@dominevo/types'
import type { AllNotificationTargetsRead } from '../shared/all-notification-targets.js'

/** Who the rule is for, and who is choosing. */
export interface TargetChooser {
  /** `null` = a house rule. */
  readonly ownerUserId: string | null
  readonly ownerIsAdmin: boolean
  /** An administrator choosing for somebody else: what belongs to nobody may be given too. */
  readonly onBehalf: boolean
}

function mayUse(target: NotificationTargetRef, chooser: TargetChooser): boolean {
  if (chooser.ownerUserId === null || chooser.ownerIsAdmin) return true
  if (target.ownerUserId === undefined) return chooser.onBehalf
  return target.ownerUserId === chooser.ownerUserId
}

/** Whether every addon that runs said its targets; one that is not running may be missing. */
export function runningAllAnswered(
  read: AllNotificationTargetsRead | null,
): read is AllNotificationTargetsRead {
  return read !== null && read.silent.length === 0
}

/** Whether every target of the hub is in `read`. */
export function isWholeRead(read: NotificationTargetsRead | null): read is NotificationTargetsRead {
  return read !== null && read.unreadable.length === 0
}

/**
 * What the form offers: the targets that could be read. `null` when none could. An empty list says
 * that there is nothing to choose, so on a partial read it is `null` too.
 */
export function targetOptionsFor(
  read: NotificationTargetsRead | null,
  chooser: TargetChooser,
): AppRuleTargetOption[] | null {
  if (read === null) return null
  const options = read.targets
    .filter((target) => mayUse(target, chooser))
    .map(({ id, name, kind, enabled }) => ({ id, label: name, kindId: kind, enabled }))
  return options.length === 0 && !isWholeRead(read) ? null : options
}

/** What `knownTargets` adds to a rule: the whole list, or nothing. */
export interface KnownTargets {
  readonly knownTargets?: AppRuleKnownTarget[]
}

/**
 * The targets a rule names, for a caller who may see all of them. An id that is left out is GONE,
 * so whatever else is not certain leaves out the whole field: a target of another person, or an id
 * that is not found while some targets could not be read. One that belongs to nobody was given to
 * the rule by an administrator, and its owner is told its name.
 */
export function knownTargetsOf(
  targets: AppRuleTargets,
  read: NotificationTargetsRead | null,
  caller: Pick<CapCaller, 'userId' | 'isAdmin'>,
): KnownTargets {
  if (targets.kind !== 'ids') return {}
  if (targets.ids.length === 0) return { knownTargets: [] }
  if (read === null) return {}
  const byId = new Map(read.targets.map((target) => [target.id, target]))
  const found = targets.ids.flatMap((id) => byId.get(id) ?? [])
  if (found.length < targets.ids.length && !isWholeRead(read)) return {}
  const ofAnother = found.some(
    ({ ownerUserId }) => ownerUserId !== undefined && ownerUserId !== caller.userId,
  )
  if (ofAnother && !caller.isAdmin) return {}
  return { knownTargets: found.map(({ id, name, enabled }) => ({ id, label: name, enabled })) }
}

export type TargetVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: 'target-not-allowed' | 'targets-unreadable' }

/**
 * `named` are the ids the rule would send to, `stored` the ones it already had. Only an id that is
 * ADDED is judged. A stored one stays, whoever it belongs to: its device may be gone, or its owner
 * may be an administrator no more, and neither may stop them from muting the rule or switching it
 * off. Whether it still receives is judged when the rule sends.
 */
export function judgeTargets(
  read: NotificationTargetsRead | null,
  chooser: TargetChooser,
  named: readonly string[],
  stored: readonly string[],
): TargetVerdict {
  if (named.length === 0) return { ok: true }
  const known = new Map((read?.targets ?? []).map((target) => [target.id, target]))
  let unreadable = false
  for (const id of named) {
    if (stored.includes(id)) continue
    const target = known.get(id)
    if (target !== undefined && mayUse(target, chooser)) continue
    if (target === undefined && (read === null || read.unreadable.length > 0)) {
      unreadable = true
      continue
    }
    return { ok: false, code: 'target-not-allowed' }
  }
  return unreadable ? { ok: false, code: 'targets-unreadable' } : { ok: true }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTargetType(node: Readonly<Record<string, unknown>>): boolean {
  return typeof node['type'] === 'string' && node['type'].startsWith('notification-target')
}

/** The keys of every notification target field of a form, nested ones included. */
function targetFieldKeys(node: unknown, into: Set<string>): Set<string> {
  if (Array.isArray(node)) {
    for (const item of node) targetFieldKeys(item, into)
    return into
  }
  if (!isRecord(node)) return into
  if (isTargetType(node) && typeof node['key'] === 'string') into.add(node['key'])
  for (const value of Object.values(node)) targetFieldKeys(value, into)
  return into
}

/** The config keys that hold targets: the declared ones and every target field of the form. */
function targetKeysOf(kind: Pick<RuleKind, 'form' | 'targetFields'>): ReadonlySet<string> {
  return targetFieldKeys(kind.form.sections, new Set(kind.targetFields ?? []))
}

/** What a reader is not told: the config keys that hold targets, and the ids of targets. */
interface Hidden {
  readonly keys: ReadonlySet<string>
  readonly ids: ReadonlySet<string>
}

function namesHidden(value: unknown, ids: ReadonlySet<string>): boolean {
  if (typeof value === 'string') return ids.has(value)
  return Array.isArray(value) && value.some((item) => namesHidden(item, ids))
}

/** Whether a key, dotted for a nested one, is or contains the id of a target. */
function keyNames(key: unknown, ids: ReadonlySet<string>): boolean {
  if (typeof key !== 'string') return false
  return ids.has(key) || key.split('.').some((part) => ids.has(part))
}

function stripRecord(
  record: Readonly<Record<string, unknown>>,
  hidden: Hidden,
): Record<string, unknown> {
  const { keys, ids } = hidden
  return Object.fromEntries(
    Object.entries(record)
      .filter(([key, value]) => !keys.has(key) && !keyNames(key, ids) && !namesHidden(value, ids))
      .map(([key, value]) => [key, stripValue(value, hidden)]),
  )
}

function stripValue(value: unknown, hidden: Hidden): unknown {
  if (Array.isArray(value)) return value.map((item) => stripValue(item, hidden))
  return isRecord(value) ? stripRecord(value, hidden) : value
}

/**
 * `config` without its targets, for a person who is not told them: the target fields at any depth,
 * and whatever else names one of `targetIds`.
 */
export function withoutTargets(
  kind: Pick<RuleKind, 'form' | 'targetFields'>,
  config: Readonly<Record<string, unknown>>,
  targetIds: readonly string[],
): Record<string, unknown> {
  return stripRecord(config, { keys: targetKeysOf(kind), ids: new Set(targetIds) })
}

/** What names a part of a form, never a value: kept as long as the part itself is. */
const FORM_NAMES: ReadonlySet<string> = new Set(['type', 'key', 'id', 'label', 'title'])
/** The parts of a form that hold settings: read as `config` is. */
const FORM_VALUES: ReadonlySet<string> = new Set([
  'default',
  'defaultByCountry',
  'defaultByModel',
  'defaultItem',
  'itemDefault',
  'paramsStatic',
  'value',
  'widgetConfig',
])

/** A field, or a column of a table, that holds targets. */
function isTargetField(
  node: Readonly<Record<string, unknown>>,
  keys: ReadonlySet<string>,
): boolean {
  return isTargetType(node) || (typeof node['key'] === 'string' && keys.has(node['key']))
}

/** The ids a kind itself names: in the target fields of its defaults, and as their choices. */
function targetIdsOfKind(kind: RuleKind, keys: ReadonlySet<string>): ReadonlySet<string> {
  const ids = new Set<string>()
  collectDeclared(kind.defaults, keys, ids)
  const visit = (node: unknown, inTarget: boolean): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item, inTarget)
    } else if (isRecord(node)) {
      const target = inTarget || isTargetField(node, keys)
      for (const [name, value] of Object.entries(node)) {
        if (!FORM_VALUES.has(name)) visit(value, target)
        else if (target) collectStringValues(value, ids)
        else collectDeclared(value, keys, ids)
      }
    }
  }
  visit(kind.form.sections, false)
  return ids
}

/** A list of fields that had some and has none left. */
function isEmptied(before: unknown, after: unknown): boolean {
  if (!isRecord(before) || !isRecord(after)) return false
  const [had, has] = [before['fields'], after['fields']]
  return Array.isArray(had) && had.length > 0 && Array.isArray(has) && has.length === 0
}

/** A field, tab or section that stands for one target: its label is the name of that target. */
function isNamedByTarget(
  node: Readonly<Record<string, unknown>>,
  ids: ReadonlySet<string>,
): boolean {
  return keyNames(node['key'], ids) || keyNames(node['id'], ids)
}

function stripFormList(items: readonly unknown[], hidden: Hidden): unknown[] {
  return items.flatMap((item) => {
    if (typeof item === 'string') return hidden.ids.has(item) ? [] : [item]
    if (isRecord(item)) {
      // A target field goes whole, and so does a choice: its label is the name of the target.
      if (isTargetField(item, hidden.keys) || namesHidden(item['value'], hidden.ids)) return []
      if (isNamedByTarget(item, hidden.ids)) return []
    }
    const kept = stripFormNode(item, hidden)
    return isEmptied(item, kept) ? [] : [kept]
  })
}

function stripFormNode(node: unknown, hidden: Hidden): unknown {
  if (Array.isArray(node)) return stripFormList(node, hidden)
  if (!isRecord(node)) return node
  const { ids } = hidden
  return Object.fromEntries(
    Object.entries(node).flatMap(([name, value]): [string, unknown][] => {
      if (FORM_NAMES.has(name)) return [[name, value]]
      if (typeof value === 'string' && ids.has(value)) return []
      if (name === 'showWhen' && isRecord(value) && conditionTells(value, hidden)) return []
      if (!FORM_VALUES.has(name)) return [[name, stripFormNode(value, hidden)]]
      return namesHidden(value, ids) ? [] : [[name, stripValue(value, hidden)]]
    }),
  )
}

/** A condition on a target field, or one that compares with a target. */
function conditionTells(condition: Readonly<Record<string, unknown>>, hidden: Hidden): boolean {
  const { field } = condition
  if (typeof field === 'string' && field.split('.').some((part) => hidden.keys.has(part))) {
    return true
  }
  if (keyNames(field, hidden.ids)) return true
  return Object.values(condition).some((value) => namesHidden(value, hidden.ids))
}

/**
 * The form and the defaults of a kind for a person who is not told where its rules send: without
 * the target fields, their choices and their values, and without whatever else names one of the
 * targets found there or one the hub knows. The rest of the form is as it was. While an addon that
 * runs does not say its targets, an undeclared one cannot be told from any other word: then nothing
 * of the form or the defaults is shown. An addon that is not running does not count here: it may
 * stay off for good, and its targets are hidden where the kind declares them.
 */
export function kindWithoutTargets(
  kind: RuleKind,
  read: AllNotificationTargetsRead | null,
): Pick<RuleKind, 'form' | 'defaults'> {
  if (!runningAllAnswered(read)) return { form: { sections: [] }, defaults: {} }
  const keys = targetKeysOf(kind)
  const known = read.targets.map((target) => target.id)
  const hidden: Hidden = { keys, ids: new Set([...targetIdsOfKind(kind, keys), ...known]) }
  return {
    form: RuleKindSchema.shape.form.parse(stripFormNode(kind.form, hidden)),
    defaults: stripRecord(kind.defaults, hidden),
  }
}

/** Whether a target field holds `not-shown`: what the door told a reader is no choice of targets. */
export function sendsNotShown(
  kind: Pick<RuleKind, 'form' | 'targetFields'>,
  config: Readonly<Record<string, unknown>>,
): boolean {
  const keys = targetKeysOf(kind)
  const holds = (node: unknown): boolean => {
    if (Array.isArray(node)) return node.some(holds)
    if (!isRecord(node)) return false
    return Object.entries(node).some(
      ([key, value]) =>
        (keys.has(key) && isRecord(value) && value['kind'] === 'not-shown') || holds(value),
    )
  }
  return holds(config)
}

function collectStrings(value: unknown, into: Set<string>): void {
  if (typeof value === 'string') {
    if (value !== '') into.add(value)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, into)
    return
  }
  if (!isRecord(value)) return
  for (const [key, item] of Object.entries(value)) {
    into.add(key)
    collectStrings(item, into)
  }
}

/** Every string in a value, its keys not counted. */
function collectStringValues(value: unknown, into: Set<string>): void {
  if (typeof value === 'string') {
    if (value !== '') into.add(value)
  } else if (Array.isArray(value)) {
    for (const item of value) collectStringValues(item, into)
  } else if (isRecord(value)) {
    for (const item of Object.values(value)) collectStringValues(item, into)
  }
}

function collectDeclared(value: unknown, keys: ReadonlySet<string>, into: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectDeclared(item, keys, into)
    return
  }
  if (!isRecord(value)) return
  for (const [key, item] of Object.entries(value)) {
    if (keys.has(key)) {
      for (const id of Array.isArray(item) ? item : [item]) {
        if (typeof id === 'string' && id !== '') into.add(id)
        else collectDeclared(id, keys, into)
      }
    } else collectDeclared(item, keys, into)
  }
}

/** Every target id a config names: in a target field, or a known target's id anywhere else. */
export function targetsNamedBy(
  kind: Pick<RuleKind, 'form' | 'targetFields'>,
  config: Readonly<Record<string, unknown>>,
  read: NotificationTargetsRead | null,
): string[] {
  const named = new Set<string>()
  collectDeclared(config, targetKeysOf(kind), named)
  const strings = new Set<string>()
  collectStrings(config, strings)
  for (const target of read?.targets ?? []) if (strings.has(target.id)) named.add(target.id)
  return [...named]
}
