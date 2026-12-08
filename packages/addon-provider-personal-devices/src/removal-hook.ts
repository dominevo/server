import type {
  DeviceRemovedInput,
  DeviceRemovedResult,
  IDeviceRemovalHookProvider,
  IScopedLogger,
} from '@dominevo/types'
import { personalDeviceRegistry } from './personal-device-registry.js'

/**
 * PHASE 3 HOOK POINT (Zentik, #957): a personal device is also a notification target, and its
 * registration there must be dropped when the device is deleted. Nothing is registered anywhere
 * yet, so this answers zero; the deregistration lands here and is called from the removal hook
 * below, which a tombstone reconcile also drives, so a device deleted while this addon was down
 * is deregistered too. It must stay idempotent.
 */
export async function deregisterNotificationTarget(
  _input: DeviceRemovedInput,
  _logger: IScopedLogger,
): Promise<number> {
  return 0
}

/**
 * `device-removal-hook` of the personal devices (D865). A device keeps no data of its own beyond
 * its settings (cleared centrally) and its live handle, so the hook drops the handle and runs the
 * notification-target deregistration. Idempotent.
 */
export function buildPersonalDeviceRemovalHook(logger: IScopedLogger): IDeviceRemovalHookProvider {
  return {
    onDeviceRemoved: async (input): Promise<DeviceRemovedResult> => {
      const handles = personalDeviceRegistry.removeDevice(input.deviceId) ? 1 : 0
      const targets = await deregisterNotificationTarget(input, logger)
      return { counts: { 'live-handles': handles, 'notification-targets': targets } }
    },
    // No store of this addon outlives its device, so there is no data to list for the admin cleanup.
    listDeviceData: async () => [],
  }
}
