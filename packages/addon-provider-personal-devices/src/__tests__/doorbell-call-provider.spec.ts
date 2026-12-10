import { describe, expect, it, vi } from 'vitest'
import {
  DoorbellCallUnsupportedError,
  buildDoorbellCallProvider,
} from '../call/doorbell-call-provider.js'
import { DOORBELL_CALL_KEY, DoorbellCallSettingsStore } from '../call/doorbell-call-settings.js'
import { spyLogger } from './push-test-support.js'

const DOORBELL = 700
const CAMERA = 615

function backend(initial: Record<number, Record<string, unknown>> = {}) {
  const blobs = new Map<number, Record<string, unknown>>(
    Object.entries(initial).map(([id, blob]) => [Number(id), blob]),
  )
  return {
    blobs,
    failRead: false,
    async listDeviceStoreIds() {
      if (this.failRead) throw new Error('store down')
      return [...blobs.keys()]
    },
    async readDeviceStoreBatch(ids: readonly number[]) {
      return new Map(ids.map((id) => [id, blobs.get(id) ?? {}]))
    },
    writeDeviceStore: vi.fn(async (deviceId: number, patch: Record<string, unknown>) => {
      const next = { ...blobs.get(deviceId), ...patch }
      for (const [k, v] of Object.entries(next)) if (v === undefined) delete next[k]
      blobs.set(deviceId, next)
    }),
  }
}

function setup(cameraId: number | null = CAMERA, settings = backend()) {
  const logger = spyLogger()
  const store = new DoorbellCallSettingsStore({ settings, logger })
  const provider = buildDoorbellCallProvider({
    logger,
    store,
    cameraOf: async () => cameraId,
    phones: () => [{ deviceId: 31, userId: 'u-alice', name: 'Alice phone' }],
    users: async () => [
      { userId: 'u-alice', label: 'alice' },
      { userId: 'u-bob', label: 'bob' },
    ],
  })
  return { logger, store, provider, settings }
}

describe('doorbell-call provider', () => {
  it('offers every user and every phone, and the stored list', async () => {
    const world = setup()
    await world.store.load()
    await world.provider.setSettings({
      deviceId: DOORBELL,
      settings: { entries: [{ recipient: 'user:u-alice', mode: 'both' }] },
    })
    expect(await world.provider.getOptions({ deviceId: DOORBELL })).toEqual({
      supported: true,
      candidates: [
        { recipient: 'user:u-alice', label: 'alice' },
        { recipient: 'user:u-bob', label: 'bob' },
        { recipient: 'device:31', label: 'Alice phone (alice)' },
      ],
      entries: [{ recipient: 'user:u-alice', mode: 'both' }],
    })
  })

  it('stores the list with the camera it opens, under the doorbell device', async () => {
    const world = setup()
    await world.provider.setSettings({
      deviceId: DOORBELL,
      settings: { entries: [{ recipient: 'device:31', mode: 'call' }] },
    })
    expect(world.settings.blobs.get(DOORBELL)).toEqual({
      [DOORBELL_CALL_KEY]: {
        cameraId: CAMERA,
        entries: [{ recipient: 'device:31', mode: 'call' }],
      },
    })
    expect(world.store.read(DOORBELL)).toMatchObject({ kind: 'set' })
  })

  it('an emptied list removes the setting; an absent one changes nothing', async () => {
    const world = setup()
    await world.store.load()
    await world.provider.setSettings({
      deviceId: DOORBELL,
      settings: { entries: [{ recipient: 'device:31', mode: 'call' }] },
    })
    await world.provider.setSettings({ deviceId: DOORBELL, settings: {} })
    expect(world.store.read(DOORBELL).kind).toBe('set')
    await world.provider.setSettings({
      deviceId: DOORBELL,
      settings: { entries: [] },
    })
    expect(world.settings.blobs.get(DOORBELL)).toEqual({})
    expect(world.store.read(DOORBELL)).toEqual({ kind: 'none' })
  })

  it('a doorbell with no camera is unsupported: nothing offered, nothing saved', async () => {
    const world = setup(null)
    expect(await world.provider.getOptions({ deviceId: DOORBELL })).toEqual({
      supported: false,
      candidates: [],
      entries: [],
    })
    await expect(
      world.provider.setSettings({
        deviceId: DOORBELL,
        settings: { entries: [{ recipient: 'device:31', mode: 'call' }] },
      }),
    ).rejects.toBeInstanceOf(DoorbellCallUnsupportedError)
    expect(world.settings.writeDeviceStore).not.toHaveBeenCalled()
  })
})

describe('the call list store', () => {
  it('reads unknown until a load answered, then the stored lists', async () => {
    const settings = backend({
      [DOORBELL]: {
        [DOORBELL_CALL_KEY]: {
          cameraId: CAMERA,
          entries: [{ recipient: 'user:a', mode: 'call' }],
        },
      },
      701: { other: true },
    })
    const world = setup(CAMERA, settings)
    expect(world.store.read(DOORBELL)).toEqual({ kind: 'unknown' })
    await world.store.load()
    expect(world.store.read(DOORBELL).kind).toBe('set')
    expect(world.store.read(701)).toEqual({ kind: 'none' })
  })

  it('a failed load keeps what is in memory', async () => {
    const settings = backend()
    const world = setup(CAMERA, settings)
    await world.provider.setSettings({
      deviceId: DOORBELL,
      settings: { entries: [{ recipient: 'device:31', mode: 'call' }] },
    })
    settings.failRead = true
    await world.store.load()
    expect(world.store.read(DOORBELL).kind).toBe('set')
    expect(world.logger.warn).toHaveBeenCalled()
  })
})
