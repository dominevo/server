/**
 * The typed push actions of a delivered notification (planning#1263), run on behalf of the
 * person the personal-devices route verified. The route owns the capability (who the caller
 * is); this owns what the action MEANS and whether that person may run it on THIS delivery.
 */
import {
  NC_SNOOZE_MAX_MINUTES,
  type IScopedLogger,
  type NcPushActionInput,
  type NcPushActionRefusal,
  type NcPushActionResult,
} from '@dominevo/types'
import type { NcSnoozeOwnerRead } from './dispatcher.js'
import type { NcSnoozeGrant } from './action-token.js'
import type { NcOutbox, NcOutboxEntry } from './outbox.js'

export interface PushActionsHost {
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly outbox: Pick<NcOutbox, 'getEntry' | 'deleteEntry'>
  snoozeOwnerOf(targetId: string): Promise<NcSnoozeOwnerRead>
  applyGrantedSnooze(grant: NcSnoozeGrant): Promise<void>
}

const refused = (reason: NcPushActionRefusal): NcPushActionResult => ({ ok: false, reason })

/** The window the snooze button of this very delivery opens: the camera, and the subject's class. */
function snoozeGrantOf(
  entry: NcOutboxEntry,
  userId: string,
  minutes: number,
  now: number,
): NcSnoozeGrant {
  const className = entry.payload.subject.className
  return {
    kind: 'snooze',
    id: entry.id,
    ruleId: entry.ruleId,
    ruleName: entry.payload.ruleName,
    userId,
    minutes,
    ...(className !== undefined ? { classes: [className] } : {}),
    deviceId: entry.deviceId,
    actionId: `push-snooze-${minutes}`,
    targetId: entry.targetId,
    expiresAt: now,
  }
}

export async function applyPushAction(
  host: PushActionsHost,
  input: NcPushActionInput,
): Promise<NcPushActionResult> {
  const entry = await host.outbox.getEntry(input.n)
  if (entry === null) return refused('unknown-notification')
  const log = (message: string, meta: Record<string, unknown>): void =>
    host.logger.info(message, {
      tags: { deviceId: entry.deviceId },
      meta: { ruleId: entry.ruleId, type: input.type, ...meta },
    })
  const owner = await host.snoozeOwnerOf(entry.targetId)
  if (!owner.known) {
    log('push action refused: the delivery target could not be read', { reason: owner.reason })
    return refused('not-allowed')
  }
  if (owner.ownerUserId === undefined || owner.ownerUserId !== input.userId) {
    log('push action refused: the delivery is not addressed to this person', {})
    return refused('not-allowed')
  }
  switch (input.type) {
    case 'SNOOZE': {
      const minutes = input.value
      if (
        minutes === undefined ||
        !Number.isInteger(minutes) ||
        minutes < 1 ||
        minutes > NC_SNOOZE_MAX_MINUTES
      ) {
        log('push action refused: snooze minutes out of range', { value: minutes ?? null })
        return refused('bad-value')
      }
      try {
        await host.applyGrantedSnooze(snoozeGrantOf(entry, input.userId, minutes, host.now()))
      } catch (err: unknown) {
        // An alarm rule cannot be snoozed: the same refusal the button's redemption gives.
        log('push action refused: the snooze was not opened', {
          error: err instanceof Error ? err.message : String(err),
        })
        return refused('not-allowed')
      }
      return { ok: true }
    }
    case 'DELETE':
      await host.outbox.deleteEntry(entry.id)
      return { ok: true }
    case 'POSTPONE':
    case 'MARK_AS_READ':
    case 'OPEN_NOTIFICATION':
      log('push action refused: not served by the hub yet', {})
      return refused('not-allowed')
  }
}
