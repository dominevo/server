/**
 * Which notification targets a rule may use, and which ones a `config` names. One gate for every
 * addon's rules: the choices a form is offered and what a save accepts are the same set.
 *
 * The check does not trust the addon to say where its targets are: it reads the form's target
 * fields AND looks for the id of any known target anywhere in the config. What a reader of a house
 * rule must not be told is found the same way.
 */
import type {
  AppRuleTargetOption,
  NotificationTargetRef,
  NotificationTargetsRead,
  RuleKind,
} from '@dominevo/types'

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

/** What the form offers; `null` when the targets could not all be read. */
export function targetOptionsFor(
  read: NotificationTargetsRead | null,
  chooser: TargetChooser,
): AppRuleTargetOption[] | null {
  if (read === null || read.unreadable.length > 0) return null
  return read.targets
    .filter((target) => mayUse(target, chooser))
    .map((target) => ({ id: target.id, label: target.name, kindId: target.kind }))
}

export type TargetVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: 'target-not-allowed' | 'targets-unreadable' }

/**
 * `named` are the ids the rule would send to, `stored` the ones it already had. A stored id the
 * read does not know, or that belongs to nobody, is kept: its device may be gone and that must not
 * block an edit. One that belongs to ANOTHER person is never kept.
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
    const target = known.get(id)
    if (target !== undefined && mayUse(target, chooser)) continue
    if (stored.includes(id) && target?.ownerUserId === undefined) continue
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

/** The keys of every notification target field of a form, nested ones included. */
function targetFieldKeys(node: unknown, into: Set<string>): Set<string> {
  if (Array.isArray(node)) {
    for (const item of node) targetFieldKeys(item, into)
    return into
  }
  if (!isRecord(node)) return into
  if (
    typeof node['type'] === 'string' &&
    node['type'].startsWith('notification-target') &&
    typeof node['key'] === 'string'
  ) {
    into.add(node['key'])
  }
  for (const value of Object.values(node)) targetFieldKeys(value, into)
  return into
}

/** The config keys that hold targets: the declared ones and every target field of the form. */
function targetKeysOf(kind: Pick<RuleKind, 'form' | 'targetFields'>): ReadonlySet<string> {
  return targetFieldKeys(kind.form.sections, new Set(kind.targetFields ?? []))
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
  const keys = targetKeysOf(kind)
  const ids = new Set(targetIds)
  const names = (value: unknown): boolean =>
    typeof value === 'string' ? ids.has(value) : Array.isArray(value) && value.some(names)
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip)
    return isRecord(value) ? stripRecord(value) : value
  }
  const stripRecord = (record: Readonly<Record<string, unknown>>): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(record)
        .filter(([key, value]) => !keys.has(key) && !ids.has(key) && !names(value))
        .map(([key, value]) => [key, strip(value)]),
    )
  return stripRecord(config)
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
