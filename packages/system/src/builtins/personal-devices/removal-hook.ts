import type {
  DeviceRemovedResult,
  IDeviceRemovalHookProvider,
  IScopedLogger,
} from '@dominevo/types'
import { personalDeviceRegistry } from './personal-device-registry.js'

/** What the hook needs of the push registration: revoke at the relay, then forget. */
export interface PushRevoker {
  /** 1 when a registration was revoked and dropped, 0 when there was none; throws to be retried. */
  revokeForRemoval(deviceId: number): Promise<number>
}

/** What the hook needs of the watch pairing grants: a removed phone's pending ones end. */
export interface PairingCanceller {
  cancelForPhone(phoneId: number): number
}

/** What the hook needs of the walkie plane: the sessions a removed device is in end, its mirror goes. */
export interface WalkieRevoker {
  /** Ends every session the device sends in or is woken for `revoked`; returns how many. */
  revoke(deviceId: number): number
  /** Drops the in-memory do-not-disturb of the device. */
  forget(deviceId: number): void
}

/** What the hook needs of the saved stays: a removed device's rows go. */
export interface StayRemover {
  /** Stops the runs of the device and deletes its rows; throws to be retried. */
  removeDevice(deviceId: number): Promise<number>
}

/**
 * `device-removal-hook` of the personal devices (D865). A device keeps no data of its own beyond
 * its settings (cleared centrally) and its live handle, plus its push registration and its saved
 * stays (rows the hook deletes): the hook
 * drops the handle and revokes the relay device with the send credential, which is still in the
 * keychain because the registration is a row this addon deletes itself, after the relay
 * answered. A tombstone reconcile drives this too, so a device deleted while this addon was down
 * is revoked as well, and a network error throws so the next reconcile retries. Idempotent.
 */
export function buildPersonalDeviceRemovalHook(
  logger: IScopedLogger,
  push: PushRevoker,
  pairings: PairingCanceller,
  walkie: WalkieRevoker,
  stays: StayRemover,
): IDeviceRemovalHookProvider {
  return {
    onDeviceRemoved: async (input): Promise<DeviceRemovedResult> => {
      // First: a session the device is in ends `revoked` before its handle and credential go.
      const sessions = walkie.revoke(input.deviceId)
      walkie.forget(input.deviceId)
      const handles = personalDeviceRegistry.removeDevice(input.deviceId) ? 1 : 0
      // A phone that goes takes its unredeemed grants with it; a watch it already paired keeps
      // its own credential (planning#1282), and a watch that goes has its credential revoked
      // by `revokeForRemoval` below, the same door every personal device's credential leaves by.
      const grants = pairings.cancelForPhone(input.deviceId)
      let registrations = 0
      let refused: { readonly error: unknown } | null = null
      try {
        registrations = await push.revokeForRemoval(input.deviceId)
      } catch (err: unknown) {
        logger.warn('personal device push could not be revoked on removal: it will be retried', {
          tags: { deviceId: input.deviceId },
          meta: { error: err instanceof Error ? err.message : String(err) },
        })
        refused = { error: err }
      }
      // After the credential, which must never wait for a row to go; and also when it was not
      // revoked: the positions of a removed phone never go to the geocoder again.
      const savedStays = await stays.removeDevice(input.deviceId)
      if (refused !== null) throw refused.error
      return {
        counts: {
          'live-handles': handles,
          'push-registrations': registrations,
          'watch-pairings': grants,
          'walkie-sessions': sessions,
          'saved-stays': savedStays,
        },
      }
    },
    // The push registration and the saved stays both go with the hook, which the tombstones replay: nothing for the admin cleanup.
    listDeviceData: async () => [],
  }
}
