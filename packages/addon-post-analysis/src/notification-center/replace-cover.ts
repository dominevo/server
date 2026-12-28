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
import type { NcRule, SendResult } from '@dominevo/types'
import { replacesSilenceSec, replacesWaitSec } from '@dominevo/types'
import { deviceScopeExcludes, matchesDeviceScope } from './rule-engine.js'
import type { ActionStepsOf } from './snooze-exempt.js'
import { isSnoozeExempt } from './snooze-exempt.js'
import { gateOwnerOf } from './service-value-privacy.js'

/** A winner as frozen on the covered row: everything the drain needs, no rule read. */
export interface NcCoverWinner {
  readonly ruleId: string
  readonly ruleName: string
  readonly waitMs: number
  readonly silenceMs: number
  /** The one person who may be told that this rule fired (`NcOutboxPayload.gateOwner`). */
  readonly gateOwner?: string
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
  | 'ownerUserId'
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
    const gateOwner = gateOwnerOf(w)
    winners.push({
      ruleId: w.id,
      ruleName: w.name,
      waitMs: replacesWaitSec(w.replaces) * 1000,
      silenceMs: replacesSilenceSec(w.replaces) * 1000,
      ...(gateOwner === undefined ? {} : { gateOwner }),
    })
  }
  return winners
}

/** How long a covered row is held: the longest wait among its winners. */
export function coverHoldMs(winners: readonly NcCoverWinner[]): number {
  return winners.reduce((longest, w) => Math.max(longest, w.waitMs), 0)
}

/** One fire a covered row stands for: when, and on which camera. */
export interface NcCoverFire {
  readonly at: number
  readonly deviceId: number
}

/** One row of a winner rule, as the judge reads it. */
export interface NcCoverCandidate {
  readonly id: string
  readonly ruleId: string
  readonly createdAt: number
  readonly deviceId: number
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
  /** The camera the row fired for: only a winner row on the same camera covers it. */
  readonly deviceId: number
  readonly holdEndsAt: number
  readonly now: number
  readonly rows: readonly NcCoverCandidate[]
}): NcCoverVerdict {
  let waitUntil: number | null = null
  for (const w of input.winners) {
    const from = input.firedAt - w.silenceMs
    const to = input.firedAt + w.waitMs
    for (const row of input.rows) {
      if (
        row.ruleId !== w.ruleId ||
        row.deviceId !== input.deviceId ||
        row.createdAt < from ||
        row.createdAt > to
      )
        continue
      if (row.deliveredAt !== undefined) return { kind: 'covered', by: w, winnerRowId: row.id }
      if (row.unsettled && input.now < input.holdEndsAt + NC_COVER_SETTLE_MS) {
        waitUntil = input.now + NC_COVER_RECHECK_MS
      }
    }
  }
  return waitUntil === null ? { kind: 'send' } : { kind: 'wait', until: waitUntil }
}

/**
 * Judge a row that stands for SEVERAL fires (a group summary): it is replaced only when EVERY
 * fire falls inside a winner's window and was delivered by it; one fire the winners did not
 * cover sends the whole group, and one still unsettled makes it wait.
 */
export function judgeCoverAll(input: {
  readonly winners: readonly NcCoverWinner[]
  readonly fires: readonly NcCoverFire[]
  readonly holdEndsAt: number
  readonly now: number
  readonly rows: readonly NcCoverCandidate[]
}): NcCoverVerdict {
  let first: NcCoverVerdict | null = null
  let wait: NcCoverVerdict | null = null
  for (const fire of input.fires) {
    const v = judgeCover({ ...input, firedAt: fire.at, deviceId: fire.deviceId })
    if (v.kind === 'send') return v
    if (v.kind === 'wait') wait = v
    else first = first ?? v
  }
  return wait ?? first ?? { kind: 'send' }
}

/** The winners every one of these rows names (by rule id), keeping the first row's times. */
export function commonWinners(
  rows: readonly (readonly NcCoverWinner[] | undefined)[],
): readonly NcCoverWinner[] {
  const lead = rows[0]
  if (lead === undefined) return []
  return lead.filter((w) => rows.every((r) => r?.some((o) => o.ruleId === w.ruleId) === true))
}

/**
 * Did a send REACH its recipient? `success` only says the kind did not fail: a kind that
 * accepted the notification and deliberately sent nothing (`skipped`), or a group where a
 * member was skipped, failed or still pending, also answers `success: true`. A row only
 * covers another when the whole send arrived, so the stamp is withheld unless every member
 * did (a fallback member that was not needed does not count against it, nor does one whose person
 * stopped the camera: the replaced row would send to everybody else twice).
 */
export function deliveredEverywhere(result: SendResult): boolean {
  if (!result.success || result.skipped !== undefined) return false
  const members = result.members
  if (members === undefined) return true
  return (
    members.length > 0 &&
    members.every(
      (m) =>
        m.status === 'sent' ||
        (m.status === 'skipped' &&
          (m.reason === 'escalation-not-needed' || m.reason === 'stopped')),
    )
  )
}
