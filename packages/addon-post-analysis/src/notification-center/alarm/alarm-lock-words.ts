/** The words the lock keeper and the centre share about one command's outcome (D1296). */

import type { NcAlarmLockFailReason } from '@dominevo/types'

/** The kind of the events a lock sends beside its state (`event-emitter`). */
export const LOCK_OWN_EVENT_KIND = 'device-event'

/** `not-known`: it was `locked`, and `locking` is all it said since: nothing shows whether it is. */
export type NcAlarmLockVerdict = 'locked' | 'not-known' | NcAlarmLockFailReason

/** One lock the alarm could not lock. */
export interface NcAlarmLockFailure {
  readonly deviceId: number
  readonly reason: NcAlarmLockFailReason
}

/**
 * How a PERSON operates a lock. `manual` is left out: a lock says it for any bolt that moved
 * without a credential, and its own reversal after a jam can be one.
 */
export const DEVICE_PRINCIPAL_METHODS_OF_A_PERSON: ReadonlySet<string> = new Set([
  'pin',
  'rfid',
  'fingerprint',
  'finger-vein',
  'face',
  'biometric',
  'remote',
])
