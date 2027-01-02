/**
 * The typed push actions of a delivered notification (planning#1263), run on behalf of the
 * person the personal-devices route verified. The route owns the capability (who the caller
 * is); this owns what the action MEANS and whether that person may run it on THIS delivery.
 */
import {
  type IScopedLogger,
  type NcSnooze,
  type NcPushActionInput,
  type NcPushActionRefusal,
  type NcPushActionResult,
} from '@dominevo/types'
import type { NcSnoozeOwnerRead } from './dispatcher.js'
import type { NcSnoozeGrant } from './action-token.js'
import type { NcDeliveryIndex } from './delivery-index.js'
import { snoozeChoices, type SnoozeButtonRule } from './action-buttons.js'
import type { NcOutbox, NcOutboxEntry } from './outbox.js'
import { pressedDevicesOf } from './silenced-devices.js'
import { isSnoozeExempt, type ActionStepsOf } from './snooze-exempt.js'

export interface PushActionsHost {
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly outbox: Pick<NcOutbox, 'getEntry' | 'deleteEntry'>
  /** The delivery index: `input.n` is the opaque `dlv_` reference of the delivery the push named. */
  readonly deliveryIndex: Pick<NcDeliveryIndex, 'deliveryIdOf'> | undefined
  /** The STORED rule (the one the buttons are minted from), or null: deleted, or a system row. */
  ruleOf(ruleId: string): SnoozeButtonRule | null
  readonly actionStepsOf?: ActionStepsOf
  snoozeOwnerOf(targetId: string): Promise<NcSnoozeOwnerRead>
  applyGrantedSnooze(grant: NcSnoozeGrant): Promise<readonly NcSnooze[]>
}

const refused = (reason: NcPushActionRefusal): NcPushActionResult => ({ ok: false, reason })

/** The window the snooze button of this very delivery opens: the camera, and the subject's class. */
function snoozeGrantOf(
  entry: NcOutboxEntry,
  userId: string,
  minutes: number,
  now: number,
): NcSnoozeGrant {
  // The same source the URL mint reads: the dispatcher builds the mint input's `className` from
  // `entry.payload.subject.className` (both the send path and the grouped close).
  const className = entry.payload.subject.className
  // A list or a summary is silenced on the devices it names (D1352).
  const named =
    entry.payload.coveredDeviceIds ?? pressedDevicesOf(entry.payload.subject.systemEvent)
  return {
    kind: 'snooze',
    id: entry.id,
    ruleId: entry.ruleId,
    ruleName: entry.payload.ruleName,
    userId,
    presser: userId,
    minutes,
    ...(className !== undefined ? { classes: [className] } : {}),
    deviceId: entry.deviceId,
    ...(named !== undefined ? { deviceIds: named } : {}),
    actionId: `push-snooze-${minutes}`,
    targetId: entry.targetId,
    expiresAt: now,
  }
}

export async function applyPushAction(
  host: PushActionsHost,
  input: NcPushActionInput,
): Promise<NcPushActionResult> {
  const resolved = host.deliveryIndex?.deliveryIdOf(input.n) ?? {
    ok: false as const,
    reason: 'unknown' as const,
  }
  if (!resolved.ok) {
    host.logger.info('push action refused: the reference names no delivery', {
      meta: { reason: resolved.reason, type: input.type, userId: input.userId },
    })
    return refused(resolved.reason === 'expired' ? 'expired' : 'unknown-notification')
  }
  const entry = await host.outbox.getEntry(resolved.deliveryId)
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
  // A silence is each person's own: through a group, every person behind one of its phones may
  // ask for theirs (planning#1557). Every other action stays the target owner's.
  const reached =
    input.type === 'SNOOZE' && owner.people !== undefined
      ? owner.people.includes(input.userId)
      : owner.ownerUserId !== undefined && owner.ownerUserId === input.userId
  if (!reached) {
    log('push action refused: the delivery is not addressed to this person', {})
    return refused('not-allowed')
  }
  switch (input.type) {
    case 'SNOOZE': {
      // The gate the URL mint applies: a person the delivery reaches (checked above), a STORED rule
      // (a deleted or system rule had no buttons), not an alarm rule, and only the durations the
      // rule offers.
      const rule = host.ruleOf(entry.ruleId)
      if (rule === null) {
        log('push action refused: the rule no longer exists', {})
        return refused('not-allowed')
      }
      if (isSnoozeExempt(rule, host.actionStepsOf)) {
        log('push action refused: an alarm rule is never silenced', {})
        return refused('not-allowed')
      }
      const minutes = input.value
      if (minutes === undefined || !snoozeChoices(rule.snoozeOptions).includes(minutes)) {
        log('push action refused: not a duration the rule offers', { value: minutes ?? null })
        return refused('bad-value')
      }
      let opened: readonly NcSnooze[]
      try {
        opened = await host.applyGrantedSnooze(
          snoozeGrantOf(entry, input.userId, minutes, host.now()),
        )
      } catch (err: unknown) {
        // An alarm rule cannot be snoozed: the same refusal the button's redemption gives.
        log('push action refused: the snooze was not opened', {
          error: err instanceof Error ? err.message : String(err),
        })
        return refused('not-allowed')
      }
      // What this press opened, and nothing else: ending these takes the press back.
      return { ok: true, snoozeIds: opened.map(({ id }) => id) }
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
