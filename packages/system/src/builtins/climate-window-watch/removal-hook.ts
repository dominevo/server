/**
 * The `device-removal-hook` of the climate window watcher (D865): a deleted
 * climate loses its persisted hold and resume entry, driven by the tombstone,
 * never by the climate being absent from a list. Idempotent.
 */
import type { DeviceDataEntry, IDeviceRemovalHookProvider } from '@dominevo/types'
import { RESUME_KEY } from './resume-ledger.js'

export const HOLD_KEY = 'windowHold'

/** The slice of the per-device store the hook needs. */
export interface WatchDeviceStore {
  readDeviceStore(deviceId: number): Promise<Readonly<Record<string, unknown>>>
  clearDeviceStore(deviceId: number): Promise<void>
  listDeviceStoreIds(): Promise<readonly number[]>
}

export const STORE_LABEL = 'climateWindowWatch'

const NO_COUNTS: Readonly<Record<string, number>> = {}

export function createWatchRemovalHook(store: WatchDeviceStore): IDeviceRemovalHookProvider {
  const keysOf = async (deviceId: number): Promise<number> => {
    const row = await store.readDeviceStore(deviceId)
    return [HOLD_KEY, RESUME_KEY].filter((key) => row[key] !== undefined && row[key] !== null)
      .length
  }
  // `clearDeviceStore` wipes the whole row; this addon's row holds only
  // `windowHold` and `windowResume`, so nothing else is lost.
  return {
    onDeviceRemoved: async (input) => {
      const count = await keysOf(input.deviceId)
      if (count === 0) return { counts: NO_COUNTS }
      await store.clearDeviceStore(input.deviceId)
      return { counts: { [STORE_LABEL]: count } }
    },
    listDeviceData: async () => {
      const out: DeviceDataEntry[] = []
      for (const deviceId of await store.listDeviceStoreIds()) {
        const count = await keysOf(deviceId)
        if (count > 0) out.push({ store: STORE_LABEL, deviceId, count })
      }
      return out
    },
  }
}
