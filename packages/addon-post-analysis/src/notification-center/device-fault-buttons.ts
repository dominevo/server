/**
 * The "Confirm" buttons on a `device-attention-required` notification.
 *
 * A device fault is announced once per attention EPISODE (D911, D1088); the row
 * freezes the codes of the faults that episode named (`faultCodes`), and each
 * button is bound to ONE of them. What a tap does is the device's own
 * `error.acknowledgeFault({deviceId, faultCode})`: the integration decides what
 * confirming or clearing means for that code, and says `unsupported` for a fault
 * it cannot confirm from here.
 *
 * Pure, and like the update buttons it is mostly about REFUSING:
 *
 *  - **Only the raise.** A resolution has nothing left to confirm.
 *  - **Codes frozen on the row.** No code, no button: the grant carries the code
 *    the notification named and nothing a forwarded URL could widen.
 *  - **An OWNED target.** Offered on every rule that hears the kind, so the
 *    operator never opted in per button (D47): narrowing it to destinations that
 *    belong to a person is the choice made for them.
 *  - **At most {@link DEVICE_FAULT_ACK_MAX_BUTTONS}.** A lock screen shows a few
 *    buttons; an episode with more faults keeps the first ones, in the order the
 *    device listed them (the principal first).
 */

import type { NcSystemEventKind, NotificationAction } from '@dominevo/types'

/** The id prefix this button family travels under; the code follows the colon. */
const DEVICE_FAULT_ACK_BUTTON_PREFIX = 'device-fault-ack'

export const DEVICE_FAULT_ACK_MAX_BUTTONS = 3

export type NcDeviceFaultUrlMinter = (input: {
  readonly actionId: string
  readonly faultCode: string
}) => string

/** Exactly the frozen row fields the decision is a function of. */
export interface DeviceFaultButtonSubject {
  readonly kind: NcSystemEventKind
  readonly faultCodes?: readonly string[]
}

export type DeviceFaultButtonRecipient = { readonly ownerUserId?: string }

export interface BuildDeviceFaultButtonsInput {
  readonly subject: DeviceFaultButtonSubject
  readonly recipient: DeviceFaultButtonRecipient
  readonly mintUrl: NcDeviceFaultUrlMinter
  /** The label, in the hub's language; `count` is how many buttons the row gets. */
  readonly label: (input: { readonly faultCode: string; readonly count: number }) => string
}

/** Why no button was minted; `null` = some were. Exported so the caller can LOG the drop. */
export type DeviceFaultButtonRefusal = 'not-a-device-fault' | 'no-faults' | 'unowned-target'

export function deviceFaultButtonRefusal(
  subject: DeviceFaultButtonSubject,
  recipient: DeviceFaultButtonRecipient,
): DeviceFaultButtonRefusal | null {
  if (subject.kind !== 'device-attention-required') return 'not-a-device-fault'
  if ((subject.faultCodes ?? []).length === 0) return 'no-faults'
  if (recipient.ownerUserId === undefined) return 'unowned-target'
  return null
}

export function buildDeviceFaultButtons(
  input: BuildDeviceFaultButtonsInput,
): readonly NotificationAction[] {
  if (deviceFaultButtonRefusal(input.subject, input.recipient) !== null) return []
  const codes = (input.subject.faultCodes ?? []).slice(0, DEVICE_FAULT_ACK_MAX_BUTTONS)
  return codes.map((faultCode) => {
    const actionId = `${DEVICE_FAULT_ACK_BUTTON_PREFIX}:${faultCode}`
    return {
      id: actionId,
      label: input.label({ faultCode, count: codes.length }),
      url: input.mintUrl({ actionId, faultCode }),
      // The answer is a one-line page nobody reads; the slice refresh is the proof.
      mode: 'background',
    }
  })
}
