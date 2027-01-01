/**
 * One send held against the silences of the people it reaches (planning#1557), like `stopAtSend`:
 * a silence counts only for the person who set it. A notifier group is silenced as a whole only by
 * a window set for everybody; otherwise each phone is judged on its OWN owner's windows and only
 * those phones are left out. The group's owner is one more person here, never everybody's voice.
 *
 * A member left out travels as a stopped member (`stoppedMemberIds`): the group counts it as
 * settled, so no fallback is sent in its place and no retry is owed.
 */
import { errMsg, type IScopedLogger, NOTIFIER_GROUP_KIND } from '@dominevo/types'
import type { NcSnoozeGateInput, NcTargetRef } from './dispatcher.js'
import type { NcOutboxEntry, NcStoppedMember } from './outbox.js'

/** What the gate is asked, less whose delivery it is: the row, its classes, the instant. */
export type NcSnoozeAsk = Omit<NcSnoozeGateInput, 'targetId' | 'ownerUserId'>

export interface NcSnoozeAtSendDeps {
  readonly gate: (input: NcSnoozeGateInput) => Promise<string | null>
  readonly resolveTarget: (targetId: string) => Promise<NcTargetRef | null>
  readonly logger: IScopedLogger
}

export type NcSnoozeAtSend =
  | {
      readonly kind: 'send'
      /** The target without the members left out, which `stoppedMemberIds` names. */
      readonly target: NcTargetRef
      readonly silenced: readonly NcStoppedMember[]
    }
  | {
      readonly kind: 'end'
      /** The window that silenced it; for a group, the first member's. */
      readonly snoozeId: string
      readonly silenced: readonly NcStoppedMember[]
    }

export async function snoozeAtSend(
  deps: NcSnoozeAtSendDeps,
  entry: NcOutboxEntry,
  target: NcTargetRef,
  ask: NcSnoozeAsk,
): Promise<NcSnoozeAtSend> {
  const send: NcSnoozeAtSend = { kind: 'send', target, silenced: [] }
  if (target.kind !== NOTIFIER_GROUP_KIND) {
    const snoozeId = await deps.gate({
      ...ask,
      targetId: target.id,
      ...(target.ownerUserId !== undefined ? { ownerUserId: target.ownerUserId } : {}),
    })
    return snoozeId === null ? send : { kind: 'end', snoozeId, silenced: [] }
  }
  // Asked for nobody in particular: only a window set for everybody covers the group itself.
  const forAll = await deps.gate({ ...ask, targetId: target.id })
  if (forAll !== null) return { kind: 'end', snoozeId: forAll, silenced: [] }
  const tags = { deviceId: entry.deviceId }
  if (target.memberIds === undefined) {
    deps.logger.warn('the members of a group are not listed: nobody’s own silence is applied to it', {
      tags,
      meta: { ruleId: entry.ruleId, targetId: target.id },
    })
    return send
  }
  // A retry asks only about the members it is for; a member already left out is not asked twice.
  const already = new Set(target.stoppedMemberIds ?? [])
  const asked = (entry.payload.memberRetry?.members ?? target.memberIds).filter(
    (id) => !already.has(id),
  )
  const silenced: (NcStoppedMember & { readonly snoozeId: string })[] = []
  for (const memberId of asked) {
    let member: NcTargetRef | null
    try {
      member = await deps.resolveTarget(memberId)
    } catch (err) {
      deps.logger.warn('a group member could not be read: it is not left out for a silence', {
        tags,
        meta: { ruleId: entry.ruleId, targetId: target.id, memberId, error: errMsg(err) },
      })
      continue
    }
    // A phone nobody owns has no person whose silence it would be.
    if (member?.ownerUserId === undefined) continue
    const snoozeId = await deps.gate({
      ...ask,
      targetId: memberId,
      ownerUserId: member.ownerUserId,
    })
    if (snoozeId === null) continue
    silenced.push({ targetId: memberId, userId: member.ownerUserId, snoozeId })
    deps.logger.info('group member left out: its person silenced this', {
      tags,
      meta: {
        ruleId: entry.ruleId,
        targetId: target.id,
        memberId,
        userId: member.ownerUserId,
        snoozeId,
        eventId: entry.recordId,
      },
    })
  }
  const first = silenced[0]
  if (first === undefined) return send
  if (silenced.length === asked.length) return { kind: 'end', snoozeId: first.snoozeId, silenced }
  const out = new Set(silenced.map(({ targetId }) => targetId))
  return {
    kind: 'send',
    target: {
      ...target,
      memberIds: target.memberIds.filter((id) => !out.has(id)),
      stoppedMemberIds: [...already, ...out],
    },
    silenced,
  }
}
