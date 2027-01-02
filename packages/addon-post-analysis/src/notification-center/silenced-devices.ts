/**
 * Whose silence covers a device BEFORE a message is built (D1352): asked by every path that makes
 * ONE message out of several devices (a list folded from a burst, the scheduled state summary), so
 * a device a person silenced is left out of what that person gets and stays in everybody else's.
 *
 * The decision itself is the send gate's (`snoozeDecision`): an alarm rule and a row that announces
 * an intrusion are never silenced here either. It decides and records nothing: a row released
 * alone is counted by the send gate that ends it.
 *
 * A target is judged as a whole, like a person's own stop of a camera: a device is left out of a
 * group's message only when a window set for everybody covers it, or when every person behind the
 * group silenced it. One member's own silence never takes a device away from the others. An owner
 * that cannot be read changes nothing (D49): the device stays, and the line says so.
 */
import type { IScopedLogger } from '@dominevo/types'
import type { NcSnoozeGateInput } from './dispatcher.js'
import type { NcStopRecipients } from './my-device-stop-verdict.js'
import type { NcOutboxEntry } from './outbox.js'
import type { NcSystemEventSubject } from './rule-engine.js'
import { isSafetyRow } from './safety-notification.js'
import type { NcSnoozeAsk } from './snooze-at-send.js'
import { snoozeCoverage, type NcSnoozeVerdict } from './snooze-verdict.js'

/**
 * The devices a message filed under another device speaks for; `undefined` = its own `deviceId`.
 * A list that also says something of no device (a node, a danger) speaks for where it is filed
 * too: a silence of every device it names does not cover the rest of it.
 */
export function spokenDevicesOf(
  row: Pick<NcOutboxEntry, 'payload' | 'deviceId'>,
): readonly number[] | undefined {
  const { systemEvent } = row.payload.subject
  const covered = row.payload.coveredDeviceIds ?? systemEvent?.coveredDeviceIds
  if (covered !== undefined && covered.length > 0) return covered
  const listed = systemEvent?.listedDevices ?? []
  return listed.length > 0
    ? [...new Set([...listed.map(({ deviceId }) => deviceId), row.deviceId])]
    : undefined
}

/**
 * The devices a silence pressed on the WHOLE message covers; `undefined` = the message names none.
 * Empty = it names only devices in danger, which one press on a list never silences.
 */
export function pressedDevicesOf(
  system: NcSystemEventSubject | undefined,
): readonly number[] | undefined {
  const covered = system?.coveredDeviceIds
  if (covered !== undefined && covered.length > 0) return covered
  const listed = system?.listedDevices ?? []
  if (listed.length === 0) return undefined
  const inDanger = new Set(listed.flatMap(({ deviceId, danger }) => (danger ? [deviceId] : [])))
  return listed.map(({ deviceId }) => deviceId).filter((deviceId) => !inDanger.has(deviceId))
}

export interface NcDeviceSilenceHost {
  /** Whose phones a target rings; `undefined` = a phone nobody owns. */
  readonly recipientsOf: (targetId: string) => Promise<NcStopRecipients>
  /** THE snooze decision of one delivery (`snoozeDecision`). */
  readonly decide: (input: NcSnoozeGateInput) => NcSnoozeVerdict
  /** Is any window open at all? No owner is read when none is. */
  readonly anyWindow: () => boolean
  readonly logger: IScopedLogger
}

export interface NcDeviceSilenceQuery {
  readonly ruleId: string
  readonly ruleName: string
  readonly targetId: string
  readonly deviceIds: readonly number[]
  /** The class the message's row will carry, so a window limited to classes answers as at the send. */
  readonly className?: string
  readonly at: number
}

/** The devices, among `deviceIds`, silenced for a target as a whole. */
export type NcSilencedDevicesOf = (query: NcDeviceSilenceQuery) => Promise<ReadonlySet<number>>

/** Is this row silenced for its target as a whole? */
export type NcIsRowSilenced = (row: NcOutboxEntry) => Promise<boolean>

const NONE: ReadonlySet<number> = new Set()

function coveredFor(
  host: Pick<NcDeviceSilenceHost, 'decide'>,
  ask: NcSnoozeAsk,
  targetId: string,
  owners: readonly (string | undefined)[],
): boolean {
  const covers = (ownerUserId: string | undefined): boolean =>
    snoozeCoverage(
      { ...ask, targetId, ...(ownerUserId !== undefined ? { ownerUserId } : {}) },
      host.decide,
    ) !== null
  // Asked for nobody in particular: only a window set for everybody answers.
  if (covers(undefined)) return true
  return owners.length > 0 && owners.every((owner) => owner !== undefined && covers(owner))
}

async function ownersOf(
  host: NcDeviceSilenceHost,
  query: Pick<NcDeviceSilenceQuery, 'ruleId' | 'targetId' | 'deviceIds'>,
): Promise<readonly (string | undefined)[]> {
  const read = await host.recipientsOf(query.targetId)
  if (read.known) return read.owners
  for (const deviceId of query.deviceIds) {
    host.logger.warn('the owner of a target could not be read: a silenced device is kept', {
      tags: { deviceId },
      meta: { ruleId: query.ruleId, targetId: query.targetId, reason: read.reason },
    })
  }
  return []
}

export async function silencedDevicesOfTarget(
  host: NcDeviceSilenceHost,
  query: NcDeviceSilenceQuery,
): Promise<ReadonlySet<number>> {
  const asked = [...new Set(query.deviceIds)]
  if (asked.length === 0 || !host.anyWindow()) return NONE
  const owners = await ownersOf(host, { ...query, deviceIds: asked })
  const { ruleId, ruleName, targetId, className, at } = query
  const classed = className === undefined ? {} : { className }
  const silenced = asked.filter((deviceId) =>
    coveredFor(host, { ruleId, ruleName, deviceId, ...classed, at }, targetId, owners),
  )
  return silenced.length === 0 ? NONE : new Set(silenced)
}

/**
 * `ask` is what the send gate would be asked about this very row (`NcDispatcher.snoozeAskOf`). A
 * row that tells of a danger is never left out of a list, as a person's own stop never does it.
 */
export async function isRowSilencedForTarget(
  host: NcDeviceSilenceHost,
  row: Pick<NcOutboxEntry, 'ruleId' | 'targetId' | 'deviceId' | 'payload'>,
  ask: NcSnoozeAsk,
): Promise<boolean> {
  if (!host.anyWindow() || isSafetyRow(row)) return false
  const owners = await ownersOf(host, { ...row, deviceIds: ask.deviceIds ?? [row.deviceId] })
  return coveredFor(host, ask, row.targetId, owners)
}
