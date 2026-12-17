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
import type {
  NcAlarmSettings,
  NcConditions,
  NcRule,
  NcRulePatch,
  TimelapseRule,
  TimelapseRulePatch,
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

function planRule(rule: NcRule, from: number, to: number): NcRuleRepointEdit | null {
  const notes: NcRepointNote[] = []
  const conditions = conditionsMove(rule.conditions, from, to, (field, outcome) =>
    notes.push({ kind: 'rule', ruleId: rule.id, field, outcome }),
  )
  if (conditions === null) return null
  return { ruleId: rule.id, patch: { conditions }, notes }
}

function planTimelapse(
  rule: TimelapseRule,
  from: number,
  to: number,
): NcTimelapseRepointEdit | null {
  const move = moveInList(rule.deviceIds, from, to)
  if (move === null) return null
  return {
    ruleId: rule.id,
    patch: { deviceIds: [...move.next] },
    notes: [{ kind: 'timelapse', ruleId: rule.id, field: 'deviceIds', outcome: move.outcome }],
  }
}

function planSummary(rule: NcSummaryRule, from: number, to: number): NcSummaryRepointEdit | null {
  const move = moveInList(rule.deviceIds, from, to)
  if (move === null) return null
  return {
    ruleId: rule.id,
    patch: { deviceIds: [...move.next] },
    notes: [{ kind: 'summary', ruleId: rule.id, field: 'deviceIds', outcome: move.outcome }],
  }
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
  const moves = [...nonBlocking.moves, ...blocking.moves, ...secure.moves]
  if (moves.length === 0) return null
  return {
    merged: moves.some((m) => m.outcome === 'merged'),
    ...(nonBlocking.moves.length > 0 ? { nonBlocking: nonBlocking.next } : {}),
    ...(blocking.moves.length > 0 ? { blocking: blocking.next } : {}),
    ...(secure.moves.length > 0 ? { secureOnArmOff: secure.next } : {}),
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
