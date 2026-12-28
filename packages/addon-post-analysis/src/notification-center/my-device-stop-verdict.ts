/**
 * THE decision on a person's own stop of a camera (planning#1504): one place, asked by the send
 * gate and by every path that builds ONE message out of several cameras.
 *
 * It is judged per PERSON, where a personal snooze is: a phone nobody owns is never silenced, and an
 * alarm rule is exempt by the snooze's own test (`snooze-exempt.ts`, D133). A notifier group is
 * judged on each of its members, never on its owner. A row about a danger or an intrusion is never
 * stopped, whatever its camera. Owners that cannot be read change nothing: the message is
 * delivered, and the line says so (D49).
 */
import type { IScopedLogger } from '@dominevo/types'
import { readOutboxGroup } from './grouped/grouped-payload.js'
import type { NcMyDeviceStopStore } from './my-device-stop-store.js'
import type { NcOutboxEntry } from './outbox.js'
import { isSafetyRow } from './safety-notification.js'
import {
  type ActionStepsOf,
  isAlarmIntrusionRow,
  isSnoozeExempt,
  type SnoozeExemptRule,
} from './snooze-exempt.js'

/** Whose phones a target rings; `undefined` = a phone nobody owns. */
export type NcStopRecipients =
  | { readonly known: true; readonly owners: readonly (string | undefined)[] }
  | { readonly known: false; readonly reason: string }

export interface NcMyDeviceStopRules {
  readonly stops: Pick<NcMyDeviceStopStore, 'isStopped' | 'isStoppedByAnyone'>
  /** The rule as it stands now; `null` when it is gone (never exempt then). */
  readonly ruleFor: (ruleId: string) => SnoozeExemptRule | null
  readonly actionStepsOf?: ActionStepsOf
  readonly logger: IScopedLogger
}

export interface NcMyDeviceStopHost extends NcMyDeviceStopRules {
  readonly recipientsOf: (targetId: string) => Promise<NcStopRecipients>
}

export interface NcMyDeviceStopQuery {
  readonly ruleId: string
  readonly targetId: string
  readonly deviceIds: readonly number[]
}

/** What the decision reads of a row, queued or about to be. */
export type NcStoppableRow = Pick<
  NcOutboxEntry,
  'deviceId' | 'recordKind' | 'ruleId' | 'targetId' | 'payload'
>

/** The devices, among `deviceIds`, that EVERY person of a target stopped. */
export type NcStoppedDevicesOf = (query: NcMyDeviceStopQuery) => Promise<ReadonlySet<number>>

/** Did every person of the row's target stop what it is about? */
export type NcIsRowStopped = (row: NcStoppableRow) => Promise<boolean>

const NONE: ReadonlySet<number> = new Set()

/**
 * What a row is about, as alternatives: it is stopped when every device of ONE of them is. None =
 * never stopped.
 *
 * A message about several cameras is filed under one device (the system's, or the first camera), so
 * it lists them. A sensor linked to several cameras is filed under the first of them: it is judged as
 * the house-wide mute judges it, on the SENSOR, or on every camera that took its row.
 */
function silencingSets(row: NcStoppableRow): readonly (readonly number[])[] {
  const { payload } = row
  if (isSafetyRow(row) || isAlarmIntrusionRow(row)) return []
  const covered = payload.coveredDeviceIds ?? payload.subject.systemEvent?.coveredDeviceIds
  if (covered !== undefined) return covered.length === 0 ? [] : [covered]
  if (row.recordKind === 'ai-summary') return []
  const { linkedSet } = payload
  if (linkedSet !== undefined) {
    return [[linkedSet.sensorId], linkedSet.rowCameraIds].filter((ids) => ids.length > 0)
  }
  const members = readOutboxGroup(payload.group)?.members ?? []
  if (members.length > 0) {
    return [[...new Set(members.map((m) => m.eventDeviceId ?? row.deviceId))]]
  }
  return [[row.deviceId]]
}

/** The devices a row speaks for; empty when it is about none a person could stop. */
export function camerasOfRow(row: NcStoppableRow): readonly number[] {
  return silencingSets(row)[0] ?? []
}

/** Has anybody stopped a device of this row? No read of who owns what is needed when nobody did. */
export function mayBeStopped(
  host: Pick<NcMyDeviceStopRules, 'stops'>,
  row: NcStoppableRow,
): boolean {
  return silencingSets(row).some((ids) => ids.every((id) => host.stops.isStoppedByAnyone(id)))
}

function isExempt(
  host: Omit<NcMyDeviceStopRules, 'stops'>,
  query: Pick<NcMyDeviceStopQuery, 'ruleId' | 'targetId'>,
  stopped: Iterable<number>,
): boolean {
  const rule = host.ruleFor(query.ruleId)
  if (rule === null || !isSnoozeExempt(rule, host.actionStepsOf)) return false
  for (const deviceId of new Set(stopped)) {
    host.logger.info('a stopped camera still notifies: alarm rules are never silenced', {
      tags: { deviceId },
      meta: { ruleId: query.ruleId, targetId: query.targetId },
    })
  }
  return true
}

/** The devices this person stopped that silence the row for them; empty = they get it. */
export function rowStoppedBy(
  host: NcMyDeviceStopRules,
  row: NcStoppableRow,
  ownerUserId: string | undefined,
): ReadonlySet<number> {
  if (ownerUserId === undefined) return NONE
  const set = silencingSets(row).find((ids) =>
    ids.every((id) => host.stops.isStopped(ownerUserId, id)),
  )
  if (set === undefined || isExempt(host, row, set)) return NONE
  return new Set(set)
}

async function ownersOf(
  host: NcMyDeviceStopHost,
  query: NcMyDeviceStopQuery,
): Promise<readonly (string | undefined)[]> {
  const read = await host.recipientsOf(query.targetId)
  if (read.known) return read.owners
  for (const deviceId of query.deviceIds) {
    host.logger.warn('the owner of a target could not be read: a stopped camera is kept', {
      tags: { deviceId },
      meta: { ruleId: query.ruleId, targetId: query.targetId, reason: read.reason },
    })
  }
  return []
}

export async function isRowStoppedForTarget(
  host: NcMyDeviceStopHost,
  row: NcStoppableRow,
): Promise<boolean> {
  if (!mayBeStopped(host, row)) return false
  const { ruleId, targetId } = row
  const owners = await ownersOf(host, { ruleId, targetId, deviceIds: camerasOfRow(row) })
  return owners.length > 0 && owners.every((owner) => rowStoppedBy(host, row, owner).size > 0)
}

export async function stoppedDevicesOfTarget(
  host: NcMyDeviceStopHost,
  query: NcMyDeviceStopQuery,
): Promise<ReadonlySet<number>> {
  const asked = [...new Set(query.deviceIds)].filter((id) => host.stops.isStoppedByAnyone(id))
  if (asked.length === 0) return NONE
  const owners = await ownersOf(host, { ...query, deviceIds: asked })
  if (owners.length === 0) return NONE
  const stopped = asked.filter((id) =>
    owners.every((owner) => owner !== undefined && host.stops.isStopped(owner, id)),
  )
  return stopped.length === 0 || isExempt(host, query, stopped) ? NONE : new Set(stopped)
}
