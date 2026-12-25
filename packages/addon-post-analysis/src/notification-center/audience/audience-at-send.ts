/**
 * One send held against its audience (planning#1589): the target's person, or each member of a
 * group, is allowed or gets nothing.
 *
 * A target nobody owns (a shared channel, a speaker, a webhook) reaches whoever reads it, so it is
 * sent only what EVERY person of the hub may see. The same holds for an unowned group member, and
 * for a group whose members the catalog does not list.
 */
import { errMsg, type IScopedLogger } from '@dominevo/types'
import type { NcTargetRef } from '../dispatcher.js'
import type { NcDeliverResult, NcOutboxEntry } from '../outbox.js'
import type { NcAudienceVerdict } from './audience-gate.js'

export interface NcAudienceAtSendDeps {
  readonly judge: (entry: NcOutboxEntry) => Promise<NcAudienceVerdict>
  readonly resolveTarget: (targetId: string) => Promise<NcTargetRef | null>
  readonly logger: Pick<IScopedLogger, 'info' | 'warn'>
}

export type NcAudienceAtSend =
  /** `entry` carries the judged audience and `target` only the members in it. */
  | { readonly kind: 'send'; readonly entry: NcOutboxEntry; readonly target: NcTargetRef }
  | { readonly kind: 'end'; readonly result: NcDeliverResult }

type Judged = Extract<NcAudienceVerdict, { kind: 'judged' }>

function reaches(target: NcTargetRef, verdict: Judged): boolean {
  return target.ownerUserId === undefined
    ? verdict.everyone
    : verdict.allowed.has(target.ownerUserId)
}

export async function audienceAtSend(
  deps: NcAudienceAtSendDeps,
  entry: NcOutboxEntry,
  target: NcTargetRef,
): Promise<NcAudienceAtSend> {
  // One line per refusal: the rule, the reason and how many, never what it was about.
  const line = (reason: string, barred: number, error?: string) => ({
    tags: { deviceId: entry.deviceId },
    meta: {
      ruleId: entry.ruleId,
      targetId: target.id,
      reason,
      barred,
      ...(error !== undefined ? { error } : {}),
    },
  })
  const recipients = target.memberIds?.length ?? 1
  const refuse = (reason: string, barred: number): NcAudienceAtSend => {
    deps.logger.info(
      'notification not sent: its people may not see the subject',
      line(reason, barred),
    )
    return {
      kind: 'end',
      result: {
        ok: false,
        error: `audience: ${reason}`,
        permanent: true,
        audienceRefused: 'barred',
      },
    }
  }
  const unanswered = (error: string): NcAudienceAtSend => {
    deps.logger.warn(
      'notification held: who may see its subject was not answered',
      line('unanswered', recipients, error),
    )
    const waiting = entry.payload.memberRetry
    return {
      kind: 'end',
      result: {
        ok: false,
        error: 'audience: unanswered',
        permanent: false,
        audienceRefused: 'unanswered',
        ...(waiting !== undefined ? { retry: waiting } : {}),
      },
    }
  }

  const verdict = await deps.judge(entry)
  if (verdict.kind === 'open') return { kind: 'send', entry, target }
  if (verdict.kind === 'no-subject') return refuse('no-subject', recipients)
  if (verdict.kind === 'unanswered') return unanswered(verdict.error)

  const judged: NcOutboxEntry = {
    ...entry,
    payload: { ...entry.payload, audience: [...verdict.allowed] },
  }
  if (target.memberIds === undefined) {
    return reaches(target, verdict)
      ? { kind: 'send', entry: judged, target }
      : refuse(target.ownerUserId === undefined ? 'shared-target' : 'barred', 1)
  }

  const allowed: string[] = []
  for (const memberId of target.memberIds) {
    let member: NcTargetRef | null
    try {
      member = await deps.resolveTarget(memberId)
    } catch (err) {
      return unanswered(`a group member could not be read: ${errMsg(err)}`)
    }
    if (member !== null && reaches(member, verdict)) allowed.push(memberId)
  }
  const earlier = entry.payload.memberRetry
  const named =
    earlier === undefined ? allowed : earlier.members.filter((id) => allowed.includes(id))
  const barred = (earlier?.members ?? target.memberIds).length - named.length
  if (named.length === 0) {
    if (earlier?.reached !== true) return refuse('barred', barred)
    deps.logger.info(
      'group retry ended: the members left may not see the subject',
      line('barred', barred),
    )
    return {
      kind: 'end',
      result: { ok: true, unreached: 'audience: barred', audience: [...verdict.allowed] },
    }
  }
  if (barred > 0) {
    deps.logger.info('group members left out: they may not see the subject', line('barred', barred))
  }
  return {
    kind: 'send',
    entry:
      earlier === undefined
        ? judged
        : {
            ...judged,
            payload: {
              ...judged.payload,
              memberRetry: { ...earlier, members: named, clean: earlier.clean && barred === 0 },
            },
          },
    target: {
      ...target,
      memberIds: allowed,
      ...(allowed.length < target.memberIds.length
        ? { barredMemberIds: target.memberIds.filter((id) => !allowed.includes(id)) }
        : {}),
    },
  }
}
