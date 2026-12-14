/**
 * The `device-removal-hook` of the guest-access addon (D865): a deleted lock loses its
 * persisted grants, driven by the tombstone and never by the lock being absent from a list.
 * Idempotent.
 */
import type { DeviceDataEntry, IDeviceRemovalHookProvider } from '@dominevo/types'

/** The key of the per-device store the grants live under. */
export const GRANTS_KEY = 'guestGrants'
export const STORE_LABEL = 'lockGuestAccess'

const NO_COUNTS: Readonly<Record<string, number>> = {}

export interface GuestDeviceStore {
  readDeviceStore(deviceId: number): Promise<Readonly<Record<string, unknown>>>
  clearDeviceStore(deviceId: number): Promise<void>
  listDeviceStoreIds(): Promise<readonly number[]>
}

export function createGuestRemovalHook(store: GuestDeviceStore): IDeviceRemovalHookProvider {
  const countOf = async (deviceId: number): Promise<number> => {
    const grants = (await store.readDeviceStore(deviceId))[GRANTS_KEY]
    return Array.isArray(grants) ? grants.length : 0
  }
  // The row holds only `guestGrants`, so wiping it loses nothing else.
  return {
    onDeviceRemoved: async (input) => {
      const count = await countOf(input.deviceId)
      if (count === 0) return { counts: NO_COUNTS }
      await store.clearDeviceStore(input.deviceId)
      return { counts: { [STORE_LABEL]: count } }
    },
    listDeviceData: async () => {
      const out: DeviceDataEntry[] = []
      for (const deviceId of await store.listDeviceStoreIds()) {
        const count = await countOf(deviceId)
        if (count > 0) out.push({ store: STORE_LABEL, deviceId, count })
      }
      return out
    },
  }
}
