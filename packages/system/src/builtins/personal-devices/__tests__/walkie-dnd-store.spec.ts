import { describe, expect, it } from 'vitest'
import { WalkieDndStore } from '../walkie/walkie-dnd-store.js'
import { spyLogger } from './push-test-support.js'

/** A device store that MERGES a patch into the blob it already holds, as `writeDeviceStore` does. */
function mergingSettings(initial: Record<number, Record<string, unknown>> = {}) {
  const blobs = new Map<number, Record<string, unknown>>(
    Object.entries(initial).map(([id, blob]) => [Number(id), blob]),
  )
  const patches: Record<string, unknown>[] = []
  return {
    blobs,
    patches,
    backend: {
      listDeviceStoreIds: async () => [...blobs.keys()],
      readDeviceStoreBatch: async () => new Map(blobs),
      writeDeviceStore: async (deviceId: number, patch: Record<string, unknown>) => {
        patches.push(patch)
        blobs.set(deviceId, { ...(blobs.get(deviceId) ?? {}), ...patch })
      },
    },
  }
}

describe('walkie do-not-disturb store', () => {
  it('writes only its own key, so the phone mutes sharing the device blob survive', async () => {
    const world = mergingSettings({ 7: { phoneMutes: { g1: 123 } } })
    const store = new WalkieDndStore({ settings: world.backend, logger: spyLogger() })
    await store.set(7, true)
    expect(world.patches).toEqual([{ walkieDnd: true }])
    expect(world.blobs.get(7)).toEqual({ phoneMutes: { g1: 123 }, walkieDnd: true })
    expect(store.isDnd(7)).toBe(true)
  })

  it('loads the mirror from the store, and forget drops it with the removed device', async () => {
    const world = mergingSettings({ 7: { walkieDnd: true } })
    const store = new WalkieDndStore({ settings: world.backend, logger: spyLogger() })
    await store.load()
    expect(store.isDnd(7)).toBe(true)
    store.forget(7)
    expect(store.isDnd(7)).toBe(false)
  })
})
