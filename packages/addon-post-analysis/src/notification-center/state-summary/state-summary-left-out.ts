/**
 * What a scheduled state summary leaves out for ONE recipient: the cameras they stopped for
 * themselves (planning#1504) and the devices they silenced (D1352). Everybody else gets them.
 *
 * A failed read leaves the summary as it is (D49). A summary with nothing left is not worded for
 * that recipient: when one reason alone emptied it, it is queued whole and the send gate ends the
 * row, so the history says why; when the two reasons emptied it together no gate would end it, so
 * it is dropped here and the line says so.
 */
import type { IScopedLogger, NcRule } from '@dominevo/types'
import type { NcStoppedDevicesOf } from '../my-device-stop-verdict.js'
import { NC_UNCLASSED_SUBJECT } from '../rule-engine.js'
import type { NcSilencedDevicesOf } from '../silenced-devices.js'
import {
  devicesOfSummary,
  isEmptyStateSummary,
  type NcStateSummary,
  withoutDevices,
} from './state-summary.js'

export interface NcSummaryDeviceStops {
  readonly isStoppedByAnyone: (deviceId: number) => boolean
  readonly stoppedDevicesOf: NcStoppedDevicesOf
  /** The target ids a summary of the rule addresses. */
  readonly recipients: (rule: NcRule) => Promise<readonly string[]>
}

export interface NcSummaryDeviceSilences {
  /** Is any window open at all? Nobody is asked when none is. */
  readonly anyWindow: () => boolean
  readonly silencedDevicesOf: NcSilencedDevicesOf
  /** The target ids a summary of the rule addresses. */
  readonly recipients: (rule: NcRule) => Promise<readonly string[]>
}

export interface NcLeftOutDeps {
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly deviceStops?: NcSummaryDeviceStops
  readonly deviceSilences?: NcSummaryDeviceSilences
}

/** The devices one recipient does not hear about, by reason. */
export interface NcLeftOut {
  readonly stopped: ReadonlySet<number>
  readonly silenced: ReadonlySet<number>
}

const NONE: ReadonlySet<number> = new Set()

/** Two recipients with the same key get the same wording. */
export function leftOutKey(out: NcLeftOut | undefined): string {
  const ids = (set: ReadonlySet<number>): string => [...set].toSorted((a, b) => a - b).join(',')
  return out === undefined ? '|' : `${ids(out.stopped)}|${ids(out.silenced)}`
}

async function stoppedBy(
  deps: NcLeftOutDeps,
  rule: NcRule,
  summary: NcStateSummary,
): Promise<ReadonlyMap<string, ReadonlySet<number>>> {
  const stops = deps.deviceStops
  const deviceIds = devicesOfSummary(summary).filter((id) => stops?.isStoppedByAnyone(id))
  const out = new Map<string, ReadonlySet<number>>()
  if (stops === undefined || deviceIds.length === 0) return out
  try {
    for (const targetId of await stops.recipients(rule)) {
      out.set(targetId, await stops.stoppedDevicesOf({ ruleId: rule.id, targetId, deviceIds }))
    }
    return out
  } catch (err) {
    for (const deviceId of deviceIds) {
      deps.logger.warn('state summary: who stopped a camera could not be read, it stays', {
        tags: { deviceId },
        meta: { ruleId: rule.id, error: String(err) },
      })
    }
    return new Map()
  }
}

async function silencedBy(
  deps: NcLeftOutDeps,
  rule: NcRule,
  summary: NcStateSummary,
): Promise<ReadonlyMap<string, ReadonlySet<number>>> {
  const silences = deps.deviceSilences
  const deviceIds = devicesOfSummary(summary)
  const out = new Map<string, ReadonlySet<number>>()
  if (silences === undefined || deviceIds.length === 0 || !silences.anyWindow()) return out
  try {
    for (const targetId of await silences.recipients(rule)) {
      out.set(
        targetId,
        await silences.silencedDevicesOf({
          ruleId: rule.id,
          ruleName: rule.name,
          targetId,
          deviceIds,
          className: NC_UNCLASSED_SUBJECT,
          at: deps.now(),
        }),
      )
    }
    return out
  } catch (err) {
    for (const deviceId of deviceIds) {
      deps.logger.warn('state summary: who silenced a device could not be read, it stays', {
        tags: { deviceId },
        meta: { ruleId: rule.id, error: String(err) },
      })
    }
    return new Map()
  }
}

/** What each recipient of the rule does not hear about; `null` = everybody hears everything. */
export async function leftOutBy(
  deps: NcLeftOutDeps,
  rule: NcRule,
  summary: NcStateSummary,
): Promise<ReadonlyMap<string, NcLeftOut> | null> {
  const stopped = await stoppedBy(deps, rule, summary)
  const silenced = await silencedBy(deps, rule, summary)
  const out = new Map<string, NcLeftOut>()
  for (const targetId of new Set([...stopped.keys(), ...silenced.keys()])) {
    out.set(targetId, {
      stopped: stopped.get(targetId) ?? NONE,
      silenced: silenced.get(targetId) ?? NONE,
    })
  }
  return [...out.values()].some((left) => left.stopped.size + left.silenced.size > 0) ? out : null
}

/**
 * The summary one wording group gets, or `null` when it is dropped here. An empty one that a send
 * gate will end comes back WHOLE (`unsaid`): the row is queued and ended with its reason.
 */
export function summaryLeftFor(
  logger: IScopedLogger,
  rule: NcRule,
  unsaid: NcStateSummary,
  out: NcLeftOut | undefined,
  only: ReadonlySet<string>,
): NcStateSummary | null {
  if (out === undefined) return unsaid
  const heard = withoutDevices(unsaid, out.stopped, out.silenced)
  if (!isEmptyStateSummary(heard) || isEmptyStateSummary(unsaid)) return heard
  const devices = devicesOfSummary(unsaid)
  const oneReason =
    devices.every((id) => out.stopped.has(id)) || devices.every((id) => out.silenced.has(id))
  if (oneReason) return unsaid
  for (const deviceId of devices) {
    logger.info('state summary not sent: every device of it is stopped or silenced', {
      tags: { deviceId },
      meta: {
        ruleId: rule.id,
        targetIds: [...only],
        reason: out.silenced.has(deviceId) ? 'snooze' : 'my-device-stop',
      },
    })
  }
  return null
}
