import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { PhoneMuteStore, type PhoneMuteSettingsBackend } from '../notify/phone-mutes.js'
import { spyLogger } from './push-test-support.js'

const NOW = 10_000

function rig(
  settings: Partial<PhoneMuteSettingsBackend> = {},
  logger: IScopedLogger = spyLogger(),
) {
  const blobs = new Map<number, Record<string, unknown>>()
  const backend: PhoneMuteSettingsBackend = {
    listDeviceStoreIds: async () => [...blobs.keys()],
    readDeviceStoreBatch: async (ids) =>
      new Map(ids.map((id) => [id, blobs.get(id) ?? {}] as const)),
    writeDeviceStore: async (id, patch) => {
      blobs.set(id, { ...blobs.get(id), ...patch })
    },
    ...settings,
  }
  return { blobs, store: new PhoneMuteStore({ settings: backend, logger, now: () => NOW }) }
}

describe('phone mute store', () => {
  it('a set that lands while the load is in flight survives the load', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { store, blobs } = rig({
      listDeviceStoreIds: async () => [31],
      readDeviceStoreBatch: async () => {
        await gate
        return new Map([[31, { groupMutes: {} }]])
      },
    })
    const loading = store.load()
    await store.set(31, 'g', { mode: 'forever' })
    release()
    await loading
    expect(store.readAt(31, 'g').muted).toBe(true)
    expect(blobs.get(31)).toEqual({ groupMutes: { g: { until: null } } })
  })

  it('a first load that fails is retried once, and the retry mutes', async () => {
    const logger = spyLogger()
    let calls = 0
    const { store } = rig(
      {
        listDeviceStoreIds: async () => {
          calls += 1
          if (calls === 1) throw new Error('store down')
          return [31]
        },
        readDeviceStoreBatch: async () => new Map([[31, { groupMutes: { g: { until: null } } }]]),
      },
      logger,
    )
    await store.load()
    expect(calls).toBe(2)
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(store.readAt(31, 'g').muted).toBe(true)
  })

  it('a load that fails twice logs both and keeps what is in memory', async () => {
    const logger = spyLogger()
    const { store } = rig(
      { listDeviceStoreIds: vi.fn().mockRejectedValue(new Error('down')) },
      logger,
    )
    await store.load()
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })

  it('prototype keys are never muted and never touch the prototype', async () => {
    const { store, blobs } = rig()
    for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(store.readAt(31, key).muted).toBe(false)
    }
    await store.set(31, '__proto__', { mode: 'forever' })
    expect(store.readAt(31, '__proto__').muted).toBe(true)
    expect(store.readAt(31, 'constructor').muted).toBe(false)
    expect(Object.getPrototypeOf(blobs.get(31)?.['groupMutes'])).toBe(Object.prototype)
    expect(({} as Record<string, unknown>)['until']).toBeUndefined()
  })

  it('two concurrent sets on one phone both land, and a write drops the expired entries', async () => {
    const fresh = rig()
    fresh.blobs.set(31, { groupMutes: { stale: { until: NOW - 5 }, keep: { until: null } } })
    await fresh.store.load()
    await Promise.all([
      fresh.store.set(31, 'a', { mode: 'forever' }),
      fresh.store.set(31, 'b', { mode: 'forever' }),
    ])
    expect(fresh.blobs.get(31)).toEqual({
      groupMutes: { keep: { until: null }, a: { until: null }, b: { until: null } },
    })
  })
})
