/**
 * Keep in front (planning#1636): after a notification that asks for it, the others reach the same
 * phone without a sound for some minutes. Every one is still sent, at once.
 *
 * One hold per PHONE, in memory: a restart loses it, and the next notification sounds as usual.
 * What passes is decided here only. In doubt a notification passes: a sound too many costs little,
 * an alarm nobody heard does not.
 */
import { NOTIFICATION_META_RULE_ID } from '@dominevo/types'
import type { CanonicalNotification } from './push-payload.js'
import { pushCollapseIdOf } from './push-ttl.js'

const MINUTE_MS = 60_000
/** At this priority and under, a push is quiet by itself. */
const QUIET_PRIORITY = 2
/** From this priority a push breaks through a focus: the person said it matters. */
const URGENT_PRIORITY = 4

/** The notification a phone keeps in front, and until when. */
export interface PushHold {
  readonly untilMs: number
  readonly ruleId: string | undefined
  readonly collapseId: string | undefined
  readonly deliveryRef: string | undefined
}

export interface HoldVerdict {
  /** The hold that makes this push quiet; `null`: it goes as it is. */
  readonly quietedBy: PushHold | null
  /** The push did not reach the phone: a hold it opened is taken back. */
  readonly notSent: () => void
}

export function pushRuleIdOf(notification: CanonicalNotification): string | undefined {
  const ruleId = notification.metadata?.[NOTIFICATION_META_RULE_ID]
  return typeof ruleId === 'string' && ruleId !== '' ? ruleId : undefined
}

function isUpdateOf(hold: PushHold, notification: CanonicalNotification): boolean {
  const collapseId = pushCollapseIdOf(notification)
  return (
    (hold.deliveryRef !== undefined && hold.deliveryRef === notification.deliveryRef) ||
    (hold.collapseId !== undefined && hold.collapseId === collapseId)
  )
}

/** It says neither what it is nor which rule sent it: a call, a test, a direct send. */
function isUnexplained(notification: CanonicalNotification): boolean {
  return notification.category === undefined && pushRuleIdOf(notification) === undefined
}

function passes(hold: PushHold, notification: CanonicalNotification): boolean {
  return (
    notification.priority >= URGENT_PRIORITY ||
    notification.category === 'alarm' ||
    notification.safety === true ||
    isUnexplained(notification) ||
    isUpdateOf(hold, notification)
  )
}

const NOTHING_TO_UNDO = (): void => undefined

export class KeepInFrontHolds {
  private readonly byPhone = new Map<number, PushHold>()

  /** Asked once per push, right before it leaves. */
  judge(phoneDeviceId: number, notification: CanonicalNotification, nowMs: number): HoldVerdict {
    const found = this.byPhone.get(phoneDeviceId)
    const hold = found !== undefined && found.untilMs > nowMs ? found : undefined
    if (hold === undefined) this.byPhone.delete(phoneDeviceId)
    if (notification.priority <= QUIET_PRIORITY) {
      return { quietedBy: null, notSent: NOTHING_TO_UNDO }
    }
    if (notification.keepInFront !== undefined) {
      const opened: PushHold = {
        untilMs: nowMs + notification.keepInFront.minutes * MINUTE_MS,
        ruleId: pushRuleIdOf(notification),
        collapseId: pushCollapseIdOf(notification),
        deliveryRef: notification.deliveryRef,
      }
      this.byPhone.set(phoneDeviceId, opened)
      return { quietedBy: null, notSent: () => this.takeBack(phoneDeviceId, opened, hold) }
    }
    const quiet = hold !== undefined && !passes(hold, notification)
    return { quietedBy: quiet ? hold : null, notSent: NOTHING_TO_UNDO }
  }

  /** Only while it is still the one that holds: a later notification may have taken over. */
  private takeBack(phoneDeviceId: number, opened: PushHold, before: PushHold | undefined): void {
    if (this.byPhone.get(phoneDeviceId) !== opened) return
    if (before === undefined) this.byPhone.delete(phoneDeviceId)
    else this.byPhone.set(phoneDeviceId, before)
  }
}
