import { describe, expect, it } from 'vitest'
import { createWatchRemovalHook, HOLD_KEY } from '../removal-hook.js'
import { RESUME_KEY } from '../resume-ledger.js'

function memoryStore() {
  const rows = new Map<number, Record<string, unknown>>()
  return {
    rows,
    readDeviceStore: async (id: number) => Object.assign({}, rows.get(id)),
    clearDeviceStore: async (id: number) => {
      rows.delete(id)
    },
    listDeviceStoreIds: async () => [...rows.keys()],
  }
}

const TOMBSTONE = { deviceId: 1, deletedAt: 1, providerAddonId: 'p' }

describe('climate window watch removal hook', () => {
  it('the tombstone clears the hold and the resume entry of the climate, and only that climate', async () => {
    const store = memoryStore()
    store.rows.set(1, {
      [HOLD_KEY]: { since: 5, fired: true },
      [RESUME_KEY]: { mode: 'heat', createdAt: 9 },
    })
    store.rows.set(2, { [RESUME_KEY]: { mode: 'cool', createdAt: 9 } })
    const hook = createWatchRemovalHook(store)
    expect(await hook.listDeviceData()).toEqual([
      { store: 'climateWindowWatch', deviceId: 1, count: 2 },
      { store: 'climateWindowWatch', deviceId: 2, count: 1 },
    ])
    expect(await hook.onDeviceRemoved(TOMBSTONE)).toEqual({ counts: { climateWindowWatch: 2 } })
    expect(store.rows.has(1)).toBe(false)
    expect(store.rows.get(2)).toEqual({ [RESUME_KEY]: { mode: 'cool', createdAt: 9 } })
    // Idempotent.
    expect(await hook.onDeviceRemoved(TOMBSTONE)).toEqual({ counts: {} })
  })
})
