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

type CanRing = (phoneDeviceId: number) => Promise<boolean>

function setup(
  cameraId: number | null = CAMERA,
  settings = backend(),
  canRing: CanRing = async () => true,
) {
  const logger = spyLogger()
  const store = new DoorbellCallSettingsStore({ settings, logger })
  const provider = buildDoorbellCallProvider({
    logger,
    store,
    cameraOf: async () => cameraId,
    phones: () => [
      { deviceId: 31, userId: 'u-alice', name: 'Alice phone' },
      { deviceId: 32, userId: 'u-alice', name: 'Alice tablet' },
      { deviceId: 51, userId: 'u-carol', name: 'Carol phone' },
    ],
    canRing,
    ownerOf: async () => null,
    boundCaps: async () => ['doorbell'],
    usersWhoSeeDevice: async () => [],
    users: async () => [
      { userId: 'u-alice', label: 'alice' },
      { userId: 'u-bob', label: 'bob' },
      { userId: 'u-carol', label: 'carol' },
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
        { recipient: 'user:u-alice', label: 'alice', canBeCalled: true },
        { recipient: 'user:u-bob', label: 'bob', canBeCalled: false },
        { recipient: 'user:u-carol', label: 'carol', canBeCalled: true },
        { recipient: 'device:31', label: 'Alice phone (alice)', canBeCalled: true },
        { recipient: 'device:32', label: 'Alice tablet (alice)', canBeCalled: true },
        { recipient: 'device:51', label: 'Carol phone (carol)', canBeCalled: true },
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

describe('who can be rung as a call', () => {
  function flags(candidates: readonly { recipient: string; canBeCalled?: boolean }[]) {
    return Object.fromEntries(candidates.map((c) => [c.recipient, c.canBeCalled]))
  }

  it('a phone without a call token says so; its user is callable while another phone is', async () => {
    const world = setup(CAMERA, backend(), async (id) => id === 31)
    const { candidates } = await world.provider.getOptions({ deviceId: DOORBELL })
    expect(flags(candidates)).toEqual({
      'user:u-alice': true,
      'user:u-bob': false,
      'user:u-carol': false,
      'device:31': true,
      'device:32': false,
      'device:51': false,
    })
  })

  it('a read that failed is unknown, never "cannot be called", and is logged per phone', async () => {
    const world = setup(CAMERA, backend(), async (id) => {
      if (id === 51) throw new Error('records down')
      return false
    })
    const { candidates } = await world.provider.getOptions({ deviceId: DOORBELL })
    expect(flags(candidates)).toMatchObject({ 'user:u-alice': false, 'device:32': false })
    expect(candidates.find((c) => c.recipient === 'device:51')).not.toHaveProperty('canBeCalled')
    expect(candidates.find((c) => c.recipient === 'user:u-carol')).not.toHaveProperty('canBeCalled')
    expect(JSON.stringify(world.logger.warn.mock.calls)).toContain('"deviceId":51')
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
