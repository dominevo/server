/**
 * `deviceManager.getDeviceUse` — "what refers to device D" before a delete.
 * A provider that cannot answer is NAMED with why; it is never absent and its
 * silence is never an empty list (D315, D393).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemovalHookApi } from '../device-removal-hooks.js'
import { DEVICE_USE_TIMEOUT_MS, getDeviceUse } from '../device-use.js'
import { fakeHook, registerCamera, setup } from './device-manager-harness.js'

const REFERENCE = {
  kind: 'automation',
  owner: 'core-blocks',
  refId: 'block-1',
  label: 'Porch light',
  effect: 'rewritten',
} as const

describe('getDeviceUse', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('merges the references of every provider and says how each one answered', async () => {
    const good = fakeHook('core-blocks')
    good.use = { read: 'ok', error: null, references: [REFERENCE] }
    const h = await setup({ hooks: [good] })
    const deviceId = await registerCamera(h, 'provider-rtsp', 'cam-a')

    const use = await h.provider.getDeviceUse({ deviceId })

    expect(use.references).toEqual([REFERENCE])
    expect(use.providers).toEqual([{ addonId: 'core-blocks', read: 'ok', error: null }])
  })

  it('a provider that throws is failed with its error, and the others still answer', async () => {
    const good = fakeHook('core-blocks')
    good.use = { read: 'ok', error: null, references: [REFERENCE] }
    const broken = fakeHook('notification-center')
    broken.useThrows = new Error('store unreadable')
    const h = await setup({ hooks: [good, broken] })
    const deviceId = await registerCamera(h, 'provider-rtsp', 'cam-b')

    const use = await h.provider.getDeviceUse({ deviceId })

    expect(use.providers).toContainEqual({
      addonId: 'notification-center',
      read: 'failed',
      error: 'store unreadable',
    })
    expect(use.references).toEqual([REFERENCE])
  })

  it('a provider that answers read:failed stays failed, never an empty ok', async () => {
    const hook = fakeHook('core-blocks')
    hook.use = { read: 'failed', error: 'blocks not loaded', references: [] }
    const h = await setup({ hooks: [hook] })
    const deviceId = await registerCamera(h, 'provider-rtsp', 'cam-c')

    const use = await h.provider.getDeviceUse({ deviceId })

    expect(use.providers).toEqual([
      { addonId: 'core-blocks', read: 'failed', error: 'blocks not loaded' },
    ])
  })

  it('a provider that never answers is failed after the timeout', async () => {
    const hook = fakeHook('slow')
    hook.useHangs = true
    const h = await setup({ hooks: [hook] })
    const deviceId = await registerCamera(h, 'provider-rtsp', 'cam-d')

    const pending = h.provider.getDeviceUse({ deviceId })
    await vi.advanceTimersByTimeAsync(DEVICE_USE_TIMEOUT_MS + 1)
    const use = await pending

    expect(use.providers[0]).toMatchObject({ addonId: 'slow', read: 'failed' })
    expect(use.references).toEqual([])
  })

  it('a provider without the method is not-implemented', async () => {
    const h = await setup({ hooks: [fakeHook('old-addon')] })
    const deviceId = await registerCamera(h, 'provider-rtsp', 'cam-e')

    const use = await h.provider.getDeviceUse({ deviceId })

    expect(use.providers).toEqual([{ addonId: 'old-addon', read: 'not-implemented', error: null }])
  })

  it('the timeoutMs override bounds a provider that never answers', async () => {
    const api: RemovalHookApi = {
      addons: { listCapabilityProviders: { query: async () => [{ addonId: 'slow' }] } },
      deviceRemovalHook: {
        onDeviceRemoved: { mutate: async () => ({ counts: {} }) },
        listDeviceData: { query: async () => [] },
        describeDeviceUse: { query: () => new Promise<never>(() => {}) },
        repointDeviceReferences: { mutate: () => new Promise<never>(() => {}) },
      },
    }
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      child: vi.fn(),
      withTags: vi.fn(),
    }
    const pending = getDeviceUse({ api, logger, timeoutMs: 40 }, 7)
    await vi.advanceTimersByTimeAsync(41)
    const use = await pending
    expect(use.providers).toEqual([
      { addonId: 'slow', read: 'failed', error: 'no answer within 40 ms' },
    ])
    expect(40).toBeLessThan(DEVICE_USE_TIMEOUT_MS)
  })
})
