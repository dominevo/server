/**
 * What the notification centre does to its OWN stores when a device's
 * references move to another device (a container folded into its child,
 * planning#1204) — as a pure plan, the move twin of `device-prune.ts`.
 *
 * Nothing is dropped and nothing is widened: every list that held `from` holds
 * `to` in its place (once — a list that already held `to` just loses `from`,
 * reported `merged`), and the single-device conditions (`deviceState`,
 * `deviceReading`, `scene`) follow. A scoped rule stays scoped. No I/O here:
 * the pruner re-reads each row fresh and writes it.
 */
import { relockEveryMoved } from './alarm/alarm-relock-settings.js'
import { primaryCamerasMoved } from './primary-camera.js'
import {
  appTargetId,
  type NcAlarmSettings,
  type NcConditions,
  type NcRule,
  type NcRulePatch,
  type NcRuleTarget,
  type NcTargetOverrides,
  type TimelapseRule,
  type TimelapseRulePatch,
} from '@dominevo/types'
import type { NcPruneAlarmView, NcPruneSnapshot } from './device-prune.js'
import type { NcSummaryRule, NcSummaryRulePatch } from './summary/summary-rule.js'

export type NcRepointKind = 'merged' | 'repointed'

export interface NcRepointNote {
  readonly kind: 'rule' | 'timelapse' | 'summary'
  readonly ruleId: string
  readonly field: string
  readonly outcome: NcRepointKind
}

export interface NcRuleRepointEdit {
  readonly ruleId: string
  readonly patch: NcRulePatch
  readonly notes: readonly NcRepointNote[]
}
export interface NcTimelapseRepointEdit {
  readonly ruleId: string
  readonly patch: TimelapseRulePatch
  readonly notes: readonly NcRepointNote[]
}
export interface NcSummaryRepointEdit {
  readonly ruleId: string
  readonly patch: NcSummaryRulePatch
  readonly notes: readonly NcRepointNote[]
}
export interface NcAlarmRepointEdit {
  readonly nonBlocking?: NcAlarmSettings['nonBlocking']
  readonly blocking?: NcAlarmSettings['blocking']
  readonly secureOnArmOff?: NcAlarmSettings['secureOnArmOff']
  readonly relockEvery?: NcAlarmSettings['relockEvery']
  /** The target ids the panel announces to: a merged phone's app target moves with it. */
  readonly announceTargets?: readonly string[]
  readonly merged: boolean
}

export interface NcRepointPlan {
  readonly rules: readonly NcRuleRepointEdit[]
  readonly timelapse: readonly NcTimelapseRepointEdit[]
  readonly summary: readonly NcSummaryRepointEdit[]
  readonly alarm: NcAlarmRepointEdit | null
  /** The permanent mute moves with the device: `from` was muted. */
  readonly moveMute: boolean
  /** `to` is already muted, so the mute merges. */
  readonly muteMerged: boolean
}

interface ListMove {
  readonly next: readonly number[]
  readonly outcome: NcRepointKind
}

/** `null` when `from` is not in the list. */
function moveInList(list: readonly number[], from: number, to: number): ListMove | null {
  if (!list.includes(from)) return null
  const hasTo = list.includes(to)
  const next = hasTo ? list.filter((id) => id !== from) : list.map((id) => (id === from ? to : id))
  return { next, outcome: hasTo ? 'merged' : 'repointed' }
}

function conditionsMove(
  conditions: NcConditions,
  from: number,
  to: number,
  note: (field: string, outcome: NcRepointKind) => void,
): NcConditions | null {
  let next: NcConditions = conditions
  let changed = false
  if (conditions.devices !== undefined) {
    const move = moveInList(conditions.devices, from, to)
    if (move !== null) {
      next = { ...next, devices: [...move.next] }
      changed = true
      note('conditions.devices', move.outcome)
    }
  }
  if (conditions.devicesExclude !== undefined) {
    const move = moveInList(conditions.devicesExclude, from, to)
    if (move !== null) {
      next = { ...next, devicesExclude: [...move.next] }
      changed = true
      note('conditions.devicesExclude', move.outcome)
    }
  }
  const systemEvent = conditions.systemEvent
  if (systemEvent?.deviceIds !== undefined) {
    const move = moveInList(systemEvent.deviceIds, from, to)
    if (move !== null) {
      next = { ...next, systemEvent: { ...systemEvent, deviceIds: [...move.next] } }
      changed = true
      note('conditions.systemEvent.deviceIds', move.outcome)
    }
  }
  const gate = conditions.deviceState
  if (gate !== undefined && gate.deviceId === from) {
    next = { ...next, deviceState: { ...gate, deviceId: to } }
    changed = true
    note('conditions.deviceState', 'repointed')
  }
  const reading = conditions.deviceReading
  if (reading !== undefined && reading.deviceId === from) {
    next = { ...next, deviceReading: { ...reading, deviceId: to } }
    changed = true
    note('conditions.deviceReading', 'repointed')
  }
  const scene = conditions.scene
  if (scene !== undefined && scene.deviceId === from) {
    next = { ...next, scene: { ...scene, deviceId: to } }
    changed = true
    note('conditions.scene', 'repointed')
  }
  return changed ? next : null
}

/** The app target ids of the two phones: a phone is addressed as a target, not as a device. */
interface TargetPair {
  readonly from: string
  readonly to: string
}

function targetPair(from: number, to: number): TargetPair {
  return { from: appTargetId(from), to: appTargetId(to) }
}

interface TargetListMove<T> {
  readonly next: readonly T[]
  readonly outcome: NcRepointKind
}

/** `targets` with the removed phone's entry moved onto the survivor's; the survivor's own entry wins when both are named. */
function moveTargets(
  targets: readonly NcRuleTarget[],
  pair: TargetPair,
): TargetListMove<NcRuleTarget> | null {
  const at = targets.findIndex((t) => t.targetId === pair.from)
  if (at < 0) return null
  if (targets.some((t) => t.targetId === pair.to)) {
    return { next: targets.filter((t) => t.targetId !== pair.from), outcome: 'merged' }
  }
  return {
    next: targets.map((t) => (t.targetId === pair.from ? { ...t, targetId: pair.to } : t)),
    outcome: 'repointed',
  }
}

function moveTargetIds(ids: readonly string[], pair: TargetPair): TargetListMove<string> | null {
  if (!ids.includes(pair.from)) return null
  if (ids.includes(pair.to)) {
    return { next: ids.filter((id) => id !== pair.from), outcome: 'merged' }
  }
  return { next: ids.map((id) => (id === pair.from ? pair.to : id)), outcome: 'repointed' }
}

function moveOverrides(
  overrides: NcTargetOverrides,
  pair: TargetPair,
): { readonly next: NcTargetOverrides; readonly outcome: NcRepointKind } | null {
  if (!(pair.from in overrides)) return null
  const { [pair.from]: moved, ...rest } = overrides
  if (pair.to in overrides || moved === undefined) return { next: rest, outcome: 'merged' }
  return { next: { ...rest, [pair.to]: moved }, outcome: 'repointed' }
}

function planRule(rule: NcRule, from: number, to: number): NcRuleRepointEdit | null {
  const notes: NcRepointNote[] = []
  const note = (field: string, outcome: NcRepointKind): void => {
    notes.push({ kind: 'rule', ruleId: rule.id, field, outcome })
  }
  const pair = targetPair(from, to)
  const conditions = conditionsMove(rule.conditions, from, to, note)
  const targets = moveTargets(rule.targets, pair)
  if (targets !== null) note('targets', targets.outcome)
  const overrides =
    rule.targetOverrides === undefined ? null : moveOverrides(rule.targetOverrides, pair)
  if (overrides !== null) note('targetOverrides', overrides.outcome)
  const optOuts = moveTargetIds(rule.disabledTargetIds, pair)
  if (optOuts !== null) note('disabledTargetIds', optOuts.outcome)
  const primaryCameras = primaryCamerasMoved(rule.media, from, to)
  if (primaryCameras !== null) {
    note(
      'media.primaryCameras',
      primaryCameras.length < (rule.media.primaryCameras ?? []).length ? 'merged' : 'repointed',
    )
  }
  if (notes.length === 0) return null
  const patch: NcRulePatch = {
    ...(conditions === null ? {} : { conditions }),
    ...(primaryCameras === null
      ? {}
      : { media: { ...rule.media, primaryCameras: [...primaryCameras] } }),
    ...(targets === null ? {} : { targets: [...targets.next] }),
    ...(overrides === null ? {} : { targetOverrides: overrides.next }),
    ...(optOuts === null ? {} : { disabledTargetIds: [...optOuts.next] }),
  }
  return { ruleId: rule.id, patch, notes }
}

/** The edit of a timelapse or summary rule: its devices, then its target list. */
function planDeviceAndTargets(
  kind: 'timelapse' | 'summary',
  rule: {
    readonly id: string
    readonly deviceIds: readonly number[]
    readonly targets: readonly NcRuleTarget[]
  },
  from: number,
  to: number,
): {
  readonly patch: { deviceIds?: number[]; targets?: NcRuleTarget[] }
  readonly notes: readonly NcRepointNote[]
} | null {
  const notes: NcRepointNote[] = []
  const devices = moveInList(rule.deviceIds, from, to)
  if (devices !== null)
    notes.push({ kind, ruleId: rule.id, field: 'deviceIds', outcome: devices.outcome })
  const targets = moveTargets(rule.targets, targetPair(from, to))
  if (targets !== null)
    notes.push({ kind, ruleId: rule.id, field: 'targets', outcome: targets.outcome })
  if (notes.length === 0) return null
  return {
    patch: {
      ...(devices === null ? {} : { deviceIds: [...devices.next] }),
      ...(targets === null ? {} : { targets: [...targets.next] }),
    },
    notes,
  }
}

function planTimelapse(
  rule: TimelapseRule,
  from: number,
  to: number,
): NcTimelapseRepointEdit | null {
  const plan = planDeviceAndTargets('timelapse', rule, from, to)
  return plan === null ? null : { ruleId: rule.id, ...plan }
}

function planSummary(rule: NcSummaryRule, from: number, to: number): NcSummaryRepointEdit | null {
  const plan = planDeviceAndTargets('summary', rule, from, to)
  return plan === null ? null : { ruleId: rule.id, ...plan }
}

function moveAlarmLists(
  lists: NcAlarmSettings['nonBlocking'],
  from: number,
  to: number,
): { readonly next: NcAlarmSettings['nonBlocking']; readonly moves: readonly ListMove[] } {
  const moves: ListMove[] = []
  const next = lists.map((list) => {
    const move = moveInList(list.deviceIds, from, to)
    if (move === null) return list
    moves.push(move)
    return { ...list, deviceIds: [...move.next] }
  })
  return { next, moves }
}

function planAlarm(
  alarm: NcPruneAlarmView | null,
  from: number,
  to: number,
): NcAlarmRepointEdit | null {
  if (alarm === null) return null
  const nonBlocking = moveAlarmLists(alarm.nonBlocking, from, to)
  const blocking = moveAlarmLists(alarm.blocking, from, to)
  const secure = moveAlarmLists(alarm.secureOnArmOff, from, to)
  const relock = relockEveryMoved(alarm.relockEvery ?? [], from, to)
  const announce = moveTargetIds(alarm.announceTargets, targetPair(from, to))
  const moves = [...nonBlocking.moves, ...blocking.moves, ...secure.moves]
  if (moves.length === 0 && relock.outcome === null && announce === null) return null
  return {
    merged: [
      ...moves.map((m) => m.outcome),
      relock.outcome,
      ...(announce === null ? [] : [announce.outcome]),
    ].some((outcome) => outcome === 'merged'),
    ...(nonBlocking.moves.length > 0 ? { nonBlocking: nonBlocking.next } : {}),
    ...(blocking.moves.length > 0 ? { blocking: blocking.next } : {}),
    ...(secure.moves.length > 0 ? { secureOnArmOff: secure.next } : {}),
    ...(relock.outcome !== null ? { relockEvery: relock.next } : {}),
    ...(announce === null ? {} : { announceTargets: announce.next }),
  }
}

function compact<T>(items: readonly (T | null)[]): readonly T[] {
  return items.filter((item): item is T => item !== null)
}

/** The edits moving every reference of `from` onto `to` asks of the centre's stores. Idempotent. */
export function planDeviceRepoint(
  snapshot: NcPruneSnapshot,
  from: number,
  to: number,
): NcRepointPlan {
  return {
    rules: compact(snapshot.rules.map((rule) => planRule(rule, from, to))),
    timelapse: compact(snapshot.timelapse.map((rule) => planTimelapse(rule, from, to))),
    summary: compact(snapshot.summary.map((rule) => planSummary(rule, from, to))),
    alarm: planAlarm(snapshot.alarm, from, to),
    moveMute: snapshot.mutedDeviceIds.includes(from),
    muteMerged: snapshot.mutedDeviceIds.includes(from) && snapshot.mutedDeviceIds.includes(to),
  }
}
