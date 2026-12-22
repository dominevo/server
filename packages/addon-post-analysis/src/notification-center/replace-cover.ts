/**
 * One rule replaces others (planning#1481): the notification a covered rule would send is
 * held for the winning rule's wait, and dropped only when the winner REALLY reached the same
 * recipient.
 *
 * Two halves, both here so the rule has one reading:
 *  - at ENQUEUE, {@link coverWinnersFor} freezes the winners that can cover this very row
 *    (same camera in their scope, they address this recipient, enabled) on the row, and the
 *    row is held until the longest wait has run. The hold is the outbox's own `nextAttemptAt`,
 *    so a restart during the wait loses nothing.
 *  - at DRAIN, {@link judgeCover} reads the winners' own rows (never an event, never a RAM
 *    flag) and answers `send`, `covered` or `wait`. A row is a winner's only when it carries
 *    `deliveredAt`, stamped by the one real send: a disabled, snoozed, throttled, refused,
 *    suppressed or failed delivery never has it, so it covers nothing.
 *
 * Alarm and critical-priority rows are never held and never covered. A read that fails
 * sends (D49): the judge is only ever handed rows it could read.
 */
import type { NcRule } from '@dominevo/types'
import { replacesSilenceSec, replacesWaitSec } from '@dominevo/types'
import { deviceScopeExcludes, matchesDeviceScope } from './rule-engine.js'
import type { ActionStepsOf } from './snooze-exempt.js'
import { isSnoozeExempt } from './snooze-exempt.js'

/** A winner as frozen on the covered row: everything the drain needs, no rule read. */
export interface NcCoverWinner {
  readonly ruleId: string
  readonly ruleName: string
  readonly waitMs: number
  readonly silenceMs: number
}

/** The critical tier of the canonical priority ordinal (1..5). */
export const NC_COVER_CRITICAL_PRIORITY = 5

/**
 * How long past the wait a covered row keeps waiting for a winner that fired in time but has
 * not settled yet (in flight, backing off). Bounded: after it the covered row is sent.
 */
export const NC_COVER_SETTLE_MS = 60_000
/** How soon a waiting covered row is looked at again. */
export const NC_COVER_RECHECK_MS = 3_000

/** The part of a rule the winner selection reads. */
export type NcCoverRule = Pick<
  NcRule,
  | 'id'
  | 'name'
  | 'enabled'
  | 'replaces'
  | 'conditions'
  | 'targets'
  | 'targetUsers'
  | 'disabledTargetIds'
>

/**
 * The winners that may cover a row of `rule` addressed to `targetId` on `deviceId`.
 * Empty = the row is not held at all (no link, an exempt row, or no winner can reach this
 * recipient on this camera).
 */
export function coverWinnersFor(input: {
  readonly rule: NcRule
  readonly rules: readonly NcCoverRule[]
  readonly targetId: string
  readonly deviceId: number
  readonly priority: number
  readonly actionStepsOf?: ActionStepsOf
}): readonly NcCoverWinner[] {
  const { rule, targetId, deviceId } = input
  if (input.priority >= NC_COVER_CRITICAL_PRIORITY) return []
  if (isSnoozeExempt(rule, input.actionStepsOf)) return []
  const scope = { deviceId }
  const winners: NcCoverWinner[] = []
  for (const w of input.rules) {
    if (w.id === rule.id || !w.enabled || w.replaces === undefined) continue
    if (!w.replaces.ruleIds.includes(rule.id)) continue
    const devices = w.conditions.devices
    if (devices !== undefined && devices.length > 0 && !matchesDeviceScope(devices, scope)) continue
    if (
      w.conditions.devicesExclude !== undefined &&
      deviceScopeExcludes(w.conditions.devicesExclude, scope)
    )
      continue
    if (w.disabledTargetIds.includes(targetId)) continue
    const addresses =
      w.targets.some((t) => t.targetId === targetId) || (w.targetUsers ?? []).length > 0
    if (!addresses) continue
    winners.push({
      ruleId: w.id,
      ruleName: w.name,
      waitMs: replacesWaitSec(w.replaces) * 1000,
      silenceMs: replacesSilenceSec(w.replaces) * 1000,
    })
  }
  return winners
}

/** How long a covered row is held: the longest wait among its winners. */
export function coverHoldMs(winners: readonly NcCoverWinner[]): number {
  return winners.reduce((longest, w) => Math.max(longest, w.waitMs), 0)
}

/** One row of a winner rule, as the judge reads it. */
export interface NcCoverCandidate {
  readonly id: string
  readonly ruleId: string
  readonly createdAt: number
  /** Stamped by the one real send; absent on every other outcome. */
  readonly deliveredAt?: number
  /** Still pending in this process (in flight, backing off, or held). */
  readonly unsettled: boolean
}

export type NcCoverVerdict =
  | { readonly kind: 'send' }
  | { readonly kind: 'covered'; readonly by: NcCoverWinner; readonly winnerRowId: string }
  | { readonly kind: 'wait'; readonly until: number }

/**
 * Judge ONE covered row. `firedAt` is its own fire time, `holdEndsAt` when its hold ran out,
 * `rows` the winner rules' rows for the same camera and recipient.
 */
export function judgeCover(input: {
  readonly winners: readonly NcCoverWinner[]
  readonly firedAt: number
  readonly holdEndsAt: number
  readonly now: number
  readonly rows: readonly NcCoverCandidate[]
}): NcCoverVerdict {
  let waitUntil: number | null = null
  for (const w of input.winners) {
    const from = input.firedAt - w.silenceMs
    const to = input.firedAt + w.waitMs
    for (const row of input.rows) {
      if (row.ruleId !== w.ruleId || row.createdAt < from || row.createdAt > to) continue
      if (row.deliveredAt !== undefined) return { kind: 'covered', by: w, winnerRowId: row.id }
      if (row.unsettled && input.now < input.holdEndsAt + NC_COVER_SETTLE_MS) {
        waitUntil = input.now + NC_COVER_RECHECK_MS
      }
    }
  }
  return waitUntil === null ? { kind: 'send' } : { kind: 'wait', until: waitUntil }
}
