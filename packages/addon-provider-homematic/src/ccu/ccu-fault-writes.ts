import type { Homematic } from 'nodehomematic'
import {
  WATCHDOG_CLEAR_VALUE,
  isWatchdogKey,
  watchdogVariableName,
} from '../homematic-fault-mapping.js'
import type { ServiceMessage } from './ccu-schemas.js'

/**
 * The two writes that make a CCU fault go away, shared by the CCU page's actions
 * and by the devices' `error.acknowledgeFault`: one code path, so what a button
 * in a notification does is exactly what the page's button does.
 */

export type WatchdogResetFacade = Pick<Homematic, 'systemVariables' | 'setSystemVariable'>
export type MessageAckFacade = Pick<Homematic, 'serviceMessages' | 'acknowledgeServiceMessage'>

/** Clear one WatchDog alarm variable; returns the variable's real name. Throws when it cannot. */
export async function clearWatchdogVariable(
  facade: WatchdogResetFacade,
  key: string,
): Promise<string> {
  if (!isWatchdogKey(key)) {
    throw new Error(`${key} is not a WatchDog alarm; only WatchDog alarms can be reset`)
  }
  const name = watchdogVariableName(facade.systemVariables(), key)
  if (name === null) {
    throw new Error(`The CCU has no system variable for the WatchDog alarm ${key}`)
  }
  await facade.setSystemVariable(name, WATCHDOG_CLEAR_VALUE)
  return name
}

export interface DeviceMessageAckResult {
  /** Acknowledgeable service messages of this device and code. */
  readonly matched: number
  readonly acknowledged: number
  readonly failures: readonly { readonly id: string; readonly error: string }[]
}

/** Whether a service message belongs to the device `address` (or one of its channels). */
function belongsTo(message: ServiceMessage, address: string): boolean {
  return (
    message.address !== null &&
    (message.address === address || message.address.startsWith(`${address}:`))
  )
}

/** Acknowledge the acknowledgeable service messages of ONE device whose type is `code`. */
export async function acknowledgeDeviceMessages(
  facade: MessageAckFacade,
  address: string,
  code: string,
  errorText: (error: unknown) => string,
): Promise<DeviceMessageAckResult> {
  const all = await facade.serviceMessages()
  const targets = all.filter(
    (message) => message.acknowledgeable && message.type === code && belongsTo(message, address),
  )
  let acknowledged = 0
  const failures: { id: string; error: string }[] = []
  for (const message of targets) {
    try {
      await facade.acknowledgeServiceMessage(message.id)
      acknowledged += 1
    } catch (error: unknown) {
      failures.push({ id: message.id, error: errorText(error) })
    }
  }
  return { matched: targets.length, acknowledged, failures }
}
