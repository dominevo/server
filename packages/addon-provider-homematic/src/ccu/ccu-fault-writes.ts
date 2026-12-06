import type { Homematic } from 'nodehomematic'
import { isWatchdogKey, watchdogVariableName } from '../homematic-fault-mapping.js'
import type { ServiceMessage } from './ccu-schemas.js'

/**
 * The writes that make a CCU fault go away, shared by the CCU page's actions and
 * by the devices' `error.acknowledgeFault`: a WatchDog alarm is cleared through
 * `resolveWatchdogVariable` + `clearWatchdogVariable`, and service messages are
 * acknowledged through `acknowledgeMessages`. One code path each, so what a
 * button in a notification does is exactly what the page's button does.
 */

export type WatchdogResetFacade = Pick<Homematic, 'systemVariables' | 'acknowledgeAlarm'>
export type MessageAckFacade = Pick<Homematic, 'serviceMessages' | 'acknowledgeServiceMessage'>

/** The real system-variable name of a WatchDog alarm key. Throws (no write yet) when it has none. */
export function resolveWatchdogVariable(
  facade: Pick<Homematic, 'systemVariables'>,
  key: string,
): string {
  if (!isWatchdogKey(key)) {
    throw new Error(`${key} is not a WatchDog alarm; only WatchDog alarms can be reset`)
  }
  const name = watchdogVariableName(facade.systemVariables(), key)
  if (name === null) {
    throw new Error(`The CCU has no system variable for the WatchDog alarm ${key}`)
  }
  return name
}

/**
 * Acknowledge a WatchDog alarm variable on the CCU (ReGa `AlReceipt()`, what the
 * WebUI's "Acknowledge" does). An alarm variable is read-only for a value write,
 * so it is never cleared by setting it. A failure says which alarm and why.
 */
export async function clearWatchdogVariable(
  facade: Pick<Homematic, 'acknowledgeAlarm'>,
  variable: string,
): Promise<void> {
  let after: Awaited<ReturnType<Homematic['acknowledgeAlarm']>>
  try {
    after = await facade.acknowledgeAlarm(variable)
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`The CCU did not acknowledge the alarm "${variable}": ${reason}`, {
      cause: error,
    })
  }
  // The read-back is the proof: an acknowledgement that left the alarm on is a failure.
  if (after.value === true) {
    throw new Error(`The CCU acknowledged but the WatchDog alarm "${variable}" is still active`)
  }
}

export interface MessageAckFailure {
  readonly message: ServiceMessage
  readonly error: unknown
}

export interface MessageAckResult {
  readonly acknowledged: number
  readonly failures: readonly MessageAckFailure[]
}

/** Acknowledge each message in turn; one that fails is reported, never stops the rest. */
export async function acknowledgeMessages(
  facade: Pick<Homematic, 'acknowledgeServiceMessage'>,
  messages: readonly ServiceMessage[],
): Promise<MessageAckResult> {
  let acknowledged = 0
  const failures: MessageAckFailure[] = []
  for (const message of messages) {
    try {
      await facade.acknowledgeServiceMessage(message.id)
      acknowledged += 1
    } catch (error: unknown) {
      failures.push({ message, error })
    }
  }
  return { acknowledged, failures }
}

/** Whether a service message belongs to the device `address` (or one of its channels). */
function belongsTo(message: ServiceMessage, address: string): boolean {
  return (
    message.address !== null &&
    (message.address === address || message.address.startsWith(`${address}:`))
  )
}

export interface DeviceMessageAckResult extends MessageAckResult {
  /** Acknowledgeable service messages of this device and code. */
  readonly matched: number
}

/** Acknowledge the acknowledgeable service messages of ONE device whose type is `code`. */
export async function acknowledgeDeviceMessages(
  facade: MessageAckFacade,
  address: string,
  code: string,
): Promise<DeviceMessageAckResult> {
  const all = await facade.serviceMessages()
  const targets = all.filter(
    (message) => message.acknowledgeable && message.type === code && belongsTo(message, address),
  )
  return { matched: targets.length, ...(await acknowledgeMessages(facade, targets)) }
}
