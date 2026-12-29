import type { AddonApi } from '../generated/addon-api.js'
import type { resyncCapability } from '../capabilities/resync.cap.js'
import type { InferNativeProvider } from '../capabilities/capability-definition.js'

/** The deviceManager methods a `resync` provider needs: the resync, and the forms of the device (planning#1459). */
export type AdoptionResyncClient = Pick<
  AddonApi['deviceManager'],
  'adoptionResync' | 'getDeviceForms' | 'setDeviceForm'
>

/**
 * The `resync` provider of an adopted container (#459, Q6): the work is the
 * owning addon's `device-adoption.resync`, reached through
 * `deviceManager.adoptionResync`, which also owns the "resync from zero" child
 * purge. Registering this is what makes `DeviceFeature.Resyncable` true.
 */
export function resyncThroughAdoption(
  deviceManager: AdoptionResyncClient,
  ownDeviceId: number,
): InferNativeProvider<typeof resyncCapability> {
  return {
    resync: async ({ deviceId, resetToSource }) => {
      if (deviceId !== ownDeviceId) {
        throw new Error(`resync: deviceId mismatch, expected ${ownDeviceId}, got ${deviceId}`)
      }
      return deviceManager.adoptionResync.mutate({
        camDeviceId: deviceId,
        ...(resetToSource !== undefined ? { resetToSource } : {}),
      })
    },
    // The forms of a device are the core's to keep and to judge: the container only forwards its own id.
    getForms: async ({ deviceId }) => {
      if (deviceId !== ownDeviceId) {
        throw new Error(`getForms: deviceId mismatch, expected ${ownDeviceId}, got ${deviceId}`)
      }
      return deviceManager.getDeviceForms.query({ deviceId })
    },
    setForm: async ({ deviceId, key, dryRun, stamp }) => {
      if (deviceId !== ownDeviceId) {
        throw new Error(`setForm: deviceId mismatch, expected ${ownDeviceId}, got ${deviceId}`)
      }
      return deviceManager.setDeviceForm.mutate({
        deviceId,
        key,
        dryRun,
        // Always said, so the hub can tell this addon from one that drops the stamp it was given.
        stamp: stamp ?? null,
      })
    },
  }
}
