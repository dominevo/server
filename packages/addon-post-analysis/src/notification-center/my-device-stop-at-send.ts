/**
 * One send held against the stops of the people it reaches (planning#1504), like `audienceAtSend`:
 * a person's own phone gets nothing, and a notifier group leaves out only the phones whose OWN owner
 * stopped everything the row is about. When that is every member, the row ends there.
 */
import { errMsg, type GroupMemberOutcome, NOTIFIER_GROUP_KIND } from '@dominevo/types'
import type { NcTargetRef } from './dispatcher.js'
import { mayBeStopped, type NcMyDeviceStopRules, rowStoppedBy } from './my-device-stop-verdict.js'
import type { NcDeliverResult, NcOutboxEntry, NcStoppedMember } from './outbox.js'

export interface NcStopAtSendDeps {
  readonly host: NcMyDeviceStopRules
  readonly resolveTarget: (targetId: string) => Promise<NcTargetRef | null>
}

export type NcStopAtSend =
  | {
      readonly kind: 'send'
      /** The target without the members left out, which `stoppedMemberIds` names. */
      readonly target: NcTargetRef
      readonly stopped: readonly NcStoppedMember[]
    }
  | { readonly kind: 'end'; readonly result: NcDeliverResult }

export async function stopAtSend(
  deps: NcStopAtSendDeps,
  entry: NcOutboxEntry,
  target: NcTargetRef,
): Promise<NcStopAtSend> {
  const { host } = deps
  const { logger } = host
  const earlier = entry.payload.memberRetry
  const before = earlier?.stopped ?? []
  const send: NcStopAtSend = { kind: 'send', target, stopped: before }
  if (!mayBeStopped(host, entry)) return send
  const say = (message: string, devices: ReadonlySet<number>, targetId: string): void => {
    for (const deviceId of devices) {
      logger.info(message, {
        tags: { deviceId },
        meta: { ruleId: entry.ruleId, targetId, eventId: entry.recordId },
      })
    }
  }
  if (target.kind !== NOTIFIER_GROUP_KIND) {
    const devices = rowStoppedBy(host, entry, target.ownerUserId)
    if (devices.size === 0) return send
    say('notification not sent: its recipient stopped this camera', devices, target.id)
    return { kind: 'end', result: { ok: true, stoppedByRecipient: true } }
  }
  if (target.memberIds === undefined) {
    logger.warn('the members of a group are not listed: nobody’s stop is applied to it', {
      tags: { deviceId: entry.deviceId },
      meta: { ruleId: entry.ruleId, targetId: target.id },
    })
    return send
  }
  // A retry asks only about the members it is for: the others were settled by the pass before it.
  const asked = earlier?.members ?? target.memberIds
  const now: NcStoppedMember[] = []
  for (const memberId of asked) {
    let member: NcTargetRef | null
    try {
      member = await deps.resolveTarget(memberId)
    } catch (err) {
      logger.warn('a group member could not be read: it is not left out for a stop', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, targetId: target.id, memberId, error: errMsg(err) },
      })
      continue
    }
    if (member?.ownerUserId === undefined) continue
    const devices = rowStoppedBy(host, entry, member.ownerUserId)
    if (devices.size === 0) continue
    now.push({ targetId: memberId, userId: member.ownerUserId })
    say('group member left out: its person stopped this camera', devices, memberId)
  }
  if (now.length === 0) return send
  const stopped = [...before, ...now]
  if (now.length === asked.length) {
    return {
      kind: 'end',
      result:
        earlier?.reached === true
          ? {
              ok: true,
              stoppedMembers: stopped,
              ...(earlier.clean ? { delivered: true as const } : {}),
            }
          : { ok: true, stoppedByRecipient: true },
    }
  }
  const out = new Set(now.map(({ targetId }) => targetId))
  return {
    kind: 'send',
    target: {
      ...target,
      memberIds: target.memberIds.filter((id) => !out.has(id)),
      stoppedMemberIds: [...out],
    },
    stopped,
  }
}

/** The result with who was left out: on the row that ends, or carried by the retry it leaves. */
export function withStoppedMembers(
  result: NcDeliverResult,
  stopped: readonly NcStoppedMember[],
): NcDeliverResult {
  if (stopped.length === 0) return result
  // The send may have left members out itself, for their own silence: both lists are kept.
  if (result.ok) {
    return result.stoppedByRecipient === true
      ? result
      : { ...result, stoppedMembers: [...stopped, ...(result.stoppedMembers ?? [])] }
  }
  return result.retry === undefined
    ? result
    : {
        ...result,
        retry: { ...result.retry, stopped: [...stopped, ...(result.retry.stopped ?? [])] },
      }
}

/** A group send nobody got BECAUSE of a stop: what was left are fallbacks of the phones left out. */
export function endedByStops(members: readonly GroupMemberOutcome[] | undefined): boolean {
  return (
    members !== undefined &&
    members.some((m) => m.status === 'skipped' && m.reason === 'stopped') &&
    members.every(
      (m) =>
        m.status === 'skipped' && (m.reason === 'stopped' || m.reason === 'escalation-not-needed'),
    )
  )
}
