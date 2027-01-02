/**
 * What a reader may do with ONE row of a list (D1352): silence its device for themselves, or, as an
 * administrator, take the device out of the rule that sent the list.
 *
 * Every action is bound to the delivery the row belongs to: the reference the notification carries
 * must still name a delivery, and the delivery must name the device. The person is the caller the
 * hub authenticated, judged again at the press against who the delivery reaches now; nothing in the
 * input says who is asking.
 *
 * A device leaves a rule through the list the rule already has: out of the devices it listens to
 * (never the last one: an empty list would mean every device), or into the devices it ignores. The
 * rule is written through the provider's own `updateRule`, so every guard of a rule edit runs, and
 * always with its FULL conditions: a partial `conditions` object would erase the others.
 */
import {
  type CapCaller,
  callerMayView,
  type INotificationRulesProvider,
  type IScopedLogger,
  type NcRowActionRefusal,
  type NcRowDeviceInput,
  type NcRowDeviceRemovalPreview,
  type NcRowDeviceRemovalResult,
  type NcRowSilenceInput,
  type NcRowSilenceResult,
  type NcRule,
  type NcRuleDeviceChange,
  type NcRuleDeviceChangeUndo,
  type NcRuleDeviceRestoreResult,
  type NcRuleDeviceScope,
  type NcRuleUpdateInput,
  type NcSystemEventKind,
  systemEventFilterApplies,
} from '@dominevo/types'
import { requireCapCaller, requireSignedInPerson } from './cap-caller.js'
import type { NcDeliveryIndex } from './delivery-index.js'
import type { NcSnoozeOwnerRead } from './dispatcher.js'
import type { NcOutbox, NcOutboxEntry } from './outbox.js'
import type { NcRuleStore } from './rule-store.js'
import { type ActionStepsOf, isAlarmIntrusionRow, isSnoozeExempt } from './snooze-exempt.js'
import type { NcSnoozeStore } from './snooze-store.js'

export interface RowActionsHost {
  readonly logger: IScopedLogger
  readonly outbox: Pick<NcOutbox, 'getEntry'>
  /** `n` is the opaque reference of the delivery the row belongs to. Absent = no row action. */
  readonly deliveryIndex: Pick<NcDeliveryIndex, 'deliveryIdOf'> | undefined
  readonly rules: Pick<NcRuleStore, 'get' | 'list'>
  readonly snoozes: Pick<NcSnoozeStore, 'create'>
  readonly actionStepsOf?: ActionStepsOf
  snoozeOwnerOf(targetId: string): Promise<NcSnoozeOwnerRead>
  /**
   * The provider's own rule edit: every guard of `updateRule` runs. `mayReplace` is asked about the
   * rule stored at the moment of the write, and throws to refuse it.
   */
  updateRule(
    input: NcRuleUpdateInput & { readonly caller: CapCaller },
    mayReplace: (stored: NcRule) => void,
  ): Promise<{ readonly rule: NcRule }>
}

/** The rule was written between the read a change was planned on and the write of that change. */
class RuleMovedError extends Error {
  override readonly name = 'RuleMovedError'
}

/** How many times a change is planned again on a rule others are writing, before it is refused. */
const PLAN_TRIES = 5

/**
 * Write the two device lists of `rule`, planned on it as read; `null` = it was written since, and
 * nothing was changed: the patch carries every condition, so it would undo the other edit.
 */
async function writeLists(
  host: RowActionsHost,
  rule: NcRule,
  lists: RuleDeviceLists,
  caller: CapCaller,
): Promise<NcRule | null> {
  const planned = JSON.stringify(rule.conditions)
  try {
    const written = await host.updateRule(
      { ruleId: rule.id, patch: { conditions: conditionsWith(rule, lists) }, caller },
      (stored) => {
        if (stored.updatedAt !== rule.updatedAt || JSON.stringify(stored.conditions) !== planned) {
          throw new RuleMovedError(`notification rule written meanwhile: ${rule.id}`)
        }
      },
    )
    return written.rule
  } catch (err) {
    if (err instanceof RuleMovedError) return null
    throw err
  }
}

interface Refused {
  readonly ok: false
  readonly reason: NcRowActionRefusal
}

const refused = (reason: NcRowActionRefusal): Refused => ({ ok: false, reason })

type RowRead = { readonly ok: true; readonly entry: NcOutboxEntry } | Refused

/** Does the delivery name this device? A list names its devices; a single notice is about one. */
function rowNamesDevice(entry: NcOutboxEntry, deviceId: number): boolean {
  const system = entry.payload.subject.systemEvent
  if (system?.listedDevices?.some((listed) => listed.deviceId === deviceId) === true) return true
  const covered = entry.payload.coveredDeviceIds ?? system?.coveredDeviceIds
  if (covered !== undefined) return covered.includes(deviceId)
  return entry.deviceId === deviceId || system?.deviceId === deviceId
}

async function rowOf(host: RowActionsHost, input: NcRowDeviceInput): Promise<RowRead> {
  const resolved = host.deliveryIndex?.deliveryIdOf(input.n) ?? {
    ok: false as const,
    reason: 'unknown' as const,
  }
  if (!resolved.ok) {
    return refused(resolved.reason === 'expired' ? 'expired' : 'unknown-notification')
  }
  const entry = await host.outbox.getEntry(resolved.deliveryId)
  if (entry === null) return refused('unknown-notification')
  return rowNamesDevice(entry, input.deviceId) ? { ok: true, entry } : refused('not-listed')
}

function logRefusal(
  host: RowActionsHost,
  action: string,
  input: NcRowDeviceInput,
  caller: CapCaller,
  reason: NcRowActionRefusal,
  ruleId?: string,
): Refused {
  host.logger.info('row action refused', {
    tags: { deviceId: input.deviceId },
    meta: { action, reason, userId: caller.userId, ...(ruleId !== undefined ? { ruleId } : {}) },
  })
  return refused(reason)
}

/** Silence the device of one row for the caller, whoever else the list was sent to. */
export async function silenceRowDevice(
  host: RowActionsHost,
  input: NcRowSilenceInput,
  caller: CapCaller,
): Promise<NcRowSilenceResult> {
  const action = 'silence'
  const row = await rowOf(host, input)
  if (!row.ok) return logRefusal(host, action, input, caller, row.reason)
  const { entry } = row
  if (!callerMayView(caller, input.deviceId)) {
    return logRefusal(host, action, input, caller, 'not-allowed', entry.ruleId)
  }
  // Judged at the press: the delivery must reach the caller as its target stands now.
  const owner = await host.snoozeOwnerOf(entry.targetId)
  const reached =
    owner.known &&
    (owner.people !== undefined
      ? owner.people.includes(caller.userId)
      : owner.ownerUserId === caller.userId)
  if (!reached) return logRefusal(host, action, input, caller, 'not-allowed', entry.ruleId)
  const rule = host.rules.get(entry.ruleId)
  if (isAlarmIntrusionRow(entry) || (rule !== null && isSnoozeExempt(rule, host.actionStepsOf))) {
    return logRefusal(host, action, input, caller, 'alarm-rule', entry.ruleId)
  }
  const snooze = await host.snoozes.create({
    userId: caller.userId,
    scope: 'device',
    deviceId: input.deviceId,
    durationMinutes: input.minutes,
    global: false,
    // A choice made on a row, like a button's: no digest of what it hid is owed.
    summary: false,
  })
  host.logger.info('a person silenced the device of a list row for themselves', {
    tags: { deviceId: input.deviceId },
    meta: {
      snoozeId: snooze.id,
      by: caller.userId,
      minutes: input.minutes,
      ruleId: entry.ruleId,
      deliveryId: entry.id,
    },
  })
  return { ok: true, snooze }
}

/** The two device lists of a rule of system events. */
interface RuleDeviceLists {
  readonly included: readonly number[] | undefined
  readonly excluded: readonly number[]
}

function listsOf(rule: NcRule): RuleDeviceLists | null {
  const system = rule.conditions.systemEvent
  if (system === undefined) return null
  return { included: system.deviceIds, excluded: system.excludeDeviceIds ?? [] }
}

/** The rule's conditions with these device lists and every other condition as it stands. */
function conditionsWith(rule: NcRule, lists: RuleDeviceLists): NcRule['conditions'] {
  const {
    deviceIds: _included,
    excludeDeviceIds: _excluded,
    ...system
  } = {
    ...rule.conditions.systemEvent,
    kinds: rule.conditions.systemEvent?.kinds ?? [],
  }
  return {
    ...rule.conditions,
    systemEvent: {
      ...system,
      ...(lists.included !== undefined && lists.included.length > 0
        ? { deviceIds: [...lists.included] }
        : {}),
      ...(lists.excluded.length > 0 ? { excludeDeviceIds: [...lists.excluded] } : {}),
    },
  }
}

interface PlannedRemoval {
  readonly ok: true
  readonly rule: NcRule
  readonly change: NcRuleDeviceChange
  readonly lists: RuleDeviceLists
  /** Where the device stood in the list it leaves. */
  readonly position?: number
}

function planRemoval(rule: NcRule | null, deviceId: number): PlannedRemoval | Refused {
  if (rule === null) return refused('rule-gone')
  const lists = listsOf(rule)
  if (lists === null) return refused('unsupported-rule')
  if (lists.excluded.includes(deviceId)) return refused('already-out')
  const { included } = lists
  if (included === undefined) {
    return {
      ok: true,
      rule,
      change: 'added-to-excluded',
      lists: { included, excluded: [...lists.excluded, deviceId] },
    }
  }
  const position = included.indexOf(deviceId)
  if (position < 0) return refused('already-out')
  // An empty list would mean every device: the last one stays, and the rule is switched off instead.
  if (included.length === 1) return refused('last-device')
  return {
    ok: true,
    rule,
    change: 'removed-from-included',
    lists: { included: included.filter((id) => id !== deviceId), excluded: lists.excluded },
    position,
  }
}

/** The kinds of the rule a device list applies to: what stops arriving for the device. */
function deviceKindsOf(rule: NcRule): readonly NcSystemEventKind[] {
  const kinds = rule.conditions.systemEvent?.kinds ?? []
  return kinds.filter((kind) => systemEventFilterApplies(kind, 'deviceIds'))
}

/** Does an enabled rule still speak of the device? Each family by its own lists. */
function speaksOf(rule: NcRule, deviceId: number): boolean {
  if (!rule.enabled) return false
  const lists = listsOf(rule)
  if (lists !== null) {
    if (deviceKindsOf(rule).length === 0 || lists.excluded.includes(deviceId)) return false
    return lists.included === undefined || lists.included.includes(deviceId)
  }
  const { devices, devicesExclude } = rule.conditions
  if (devicesExclude?.includes(deviceId) === true) return false
  return devices === undefined || devices.length === 0 || devices.includes(deviceId)
}

export async function previewRowDeviceRemoval(
  host: RowActionsHost,
  input: NcRowDeviceInput,
  caller: CapCaller,
): Promise<NcRowDeviceRemovalPreview> {
  const action = 'preview-removal'
  const row = await rowOf(host, input)
  if (!row.ok) return logRefusal(host, action, input, caller, row.reason)
  const plan = planRemoval(host.rules.get(row.entry.ruleId), input.deviceId)
  if (!plan.ok) return logRefusal(host, action, input, caller, plan.reason, row.entry.ruleId)
  return {
    ok: true,
    ruleId: plan.rule.id,
    ruleName: plan.rule.name,
    change: plan.change,
    kinds: [...deviceKindsOf(plan.rule)],
    otherRules: host.rules
      .list()
      .filter((other) => other.id !== plan.rule.id && speaksOf(other, input.deviceId))
      .map((other) => ({ ruleId: other.id, ruleName: other.name })),
  }
}

export async function removeRowDeviceFromRule(
  host: RowActionsHost,
  input: NcRowDeviceInput,
  caller: CapCaller,
): Promise<NcRowDeviceRemovalResult> {
  const action = 'remove-from-rule'
  const row = await rowOf(host, input)
  if (!row.ok) return logRefusal(host, action, input, caller, row.reason)
  const { ruleId } = row.entry
  for (let tries = 0; tries < PLAN_TRIES; tries += 1) {
    const plan = planRemoval(host.rules.get(ruleId), input.deviceId)
    if (!plan.ok) return logRefusal(host, action, input, caller, plan.reason, ruleId)
    const rule = await writeLists(host, plan.rule, plan.lists, caller)
    if (rule !== null) return removedFrom(host, input, caller, { plan, rule, entry: row.entry })
  }
  return logRefusal(host, action, input, caller, 'rule-changed', ruleId)
}

interface WrittenRemoval {
  readonly plan: PlannedRemoval
  /** The rule as the removal left it. */
  readonly rule: NcRule
  readonly entry: NcOutboxEntry
}

function removedFrom(
  host: RowActionsHost,
  input: NcRowDeviceInput,
  caller: CapCaller,
  { plan, rule, entry }: WrittenRemoval,
): NcRowDeviceRemovalResult {
  host.logger.info('a device was taken out of a rule from a list row', {
    tags: { deviceId: input.deviceId },
    meta: { ruleId: rule.id, change: plan.change, by: caller.userId, deliveryId: entry.id },
  })
  return {
    ok: true,
    ruleId: rule.id,
    ruleName: rule.name,
    change: plan.change,
    undo: {
      ruleId: rule.id,
      deviceId: input.deviceId,
      change: plan.change,
      ...(plan.position !== undefined ? { position: plan.position } : {}),
      ruleUpdatedAt: rule.updatedAt,
    },
  }
}

/** The lists as they were before `change`, or why they cannot be put back. */
function listsBefore(lists: RuleDeviceLists, undo: NcRuleDeviceChangeUndo): RuleDeviceLists {
  if (undo.change === 'added-to-excluded') {
    return {
      included: lists.included,
      excluded: lists.excluded.filter((id) => id !== undo.deviceId),
    }
  }
  const without = (lists.included ?? []).filter((id) => id !== undo.deviceId)
  const at = Math.min(undo.position ?? without.length, without.length)
  return {
    included: [...without.slice(0, at), undo.deviceId, ...without.slice(at)],
    excluded: lists.excluded,
  }
}

export async function undoRuleDeviceChange(
  host: RowActionsHost,
  undo: NcRuleDeviceChangeUndo,
  caller: CapCaller,
): Promise<NcRuleDeviceRestoreResult> {
  const refuse = (reason: NcRowActionRefusal): Refused => {
    host.logger.info('row action refused', {
      tags: { deviceId: undo.deviceId },
      meta: { action: 'undo-removal', reason, userId: caller.userId, ruleId: undo.ruleId },
    })
    return refused(reason)
  }
  const rule = host.rules.get(undo.ruleId)
  if (rule === null) return refuse('rule-gone')
  const lists = listsOf(rule)
  if (lists === null) return refuse('unsupported-rule')
  // Only the rule the change left: an edit in between is never overwritten.
  if (rule.updatedAt !== undo.ruleUpdatedAt) return refuse('rule-changed')
  const written = await writeLists(host, rule, listsBefore(lists, undo), caller)
  if (written === null) return refuse('rule-changed')
  host.logger.info('a device was put back into a rule', {
    tags: { deviceId: undo.deviceId },
    meta: { ruleId: rule.id, change: undo.change, by: caller.userId },
  })
  return { ok: true, ruleId: rule.id }
}

/** Make a rule speak again of a device it ignores. */
export async function restoreRuleDevice(
  host: RowActionsHost,
  input: { readonly ruleId: string; readonly deviceId: number },
  caller: CapCaller,
): Promise<NcRuleDeviceRestoreResult> {
  const refuse = (reason: NcRowActionRefusal): Refused => {
    host.logger.info('row action refused', {
      tags: { deviceId: input.deviceId },
      meta: { action: 'restore', reason, userId: caller.userId, ruleId: input.ruleId },
    })
    return refused(reason)
  }
  for (let tries = 0; tries < PLAN_TRIES; tries += 1) {
    const rule = host.rules.get(input.ruleId)
    if (rule === null) return refuse('rule-gone')
    const lists = listsOf(rule)
    if (lists === null) return refuse('unsupported-rule')
    if (!lists.excluded.includes(input.deviceId)) return refuse('not-excluded')
    const excluded = lists.excluded.filter((id) => id !== input.deviceId)
    const written = await writeLists(host, rule, { included: lists.included, excluded }, caller)
    if (written === null) continue
    host.logger.info('a rule speaks of a device again', {
      tags: { deviceId: input.deviceId },
      meta: { ruleId: rule.id, by: caller.userId },
    })
    return { ok: true, ruleId: rule.id }
  }
  return refuse('rule-changed')
}

/** The rules of system events that do not speak of every device. */
export function ruleDeviceScopes(rules: Pick<NcRuleStore, 'list'>): readonly NcRuleDeviceScope[] {
  return rules.list().flatMap((rule): NcRuleDeviceScope[] => {
    const lists = listsOf(rule)
    if (lists === null) return []
    if (lists.included === undefined && lists.excluded.length === 0) return []
    return [
      {
        ruleId: rule.id,
        ruleName: rule.name,
        enabled: rule.enabled,
        kinds: [...(rule.conditions.systemEvent?.kinds ?? [])],
        excludedDeviceIds: [...lists.excluded],
        ...(lists.included !== undefined ? { onlyDeviceIds: [...lists.included] } : {}),
      },
    ]
  })
}

/** The six cap methods of a list row, for the provider to spread. */
export type RowActionMethods = Pick<
  INotificationRulesProvider,
  | 'silenceRowDevice'
  | 'previewRowDeviceRemoval'
  | 'removeRowDeviceFromRule'
  | 'undoRuleDeviceChange'
  | 'restoreRuleDevice'
  | 'listRuleDeviceScopes'
>

/** Where the provider's host keeps what a row action reads; read at each call, never copied. */
export interface RowActionsSource extends Omit<RowActionsHost, 'deliveryIndex' | 'updateRule'> {
  readonly deps: {
    readonly dispatcher: { readonly deliveryIndex?: Pick<NcDeliveryIndex, 'deliveryIdOf'> }
  }
}

export function rowActionMethods(
  source: RowActionsSource,
  updateRule: RowActionsHost['updateRule'],
): RowActionMethods {
  const hostNow = (): RowActionsHost => ({
    logger: source.logger,
    outbox: source.outbox,
    deliveryIndex: source.deps.dispatcher.deliveryIndex,
    rules: source.rules,
    snoozes: source.snoozes,
    ...(source.actionStepsOf !== undefined ? { actionStepsOf: source.actionStepsOf } : {}),
    snoozeOwnerOf: (targetId) => source.snoozeOwnerOf(targetId),
    updateRule,
  })
  return {
    silenceRowDevice: async ({ caller, ...input }) =>
      silenceRowDevice(hostNow(), input, requireSignedInPerson('silenceRowDevice', caller)),
    previewRowDeviceRemoval: async ({ caller, ...input }) =>
      previewRowDeviceRemoval(
        hostNow(),
        input,
        requireCapCaller('previewRowDeviceRemoval', caller),
      ),
    removeRowDeviceFromRule: async ({ caller, ...input }) =>
      removeRowDeviceFromRule(
        hostNow(),
        input,
        requireCapCaller('removeRowDeviceFromRule', caller),
      ),
    undoRuleDeviceChange: async ({ caller, ...undo }) =>
      undoRuleDeviceChange(hostNow(), undo, requireCapCaller('undoRuleDeviceChange', caller)),
    restoreRuleDevice: async ({ caller, ...input }) =>
      restoreRuleDevice(hostNow(), input, requireCapCaller('restoreRuleDevice', caller)),
    listRuleDeviceScopes: async () => ({ rules: [...ruleDeviceScopes(source.rules)] }),
  }
}
