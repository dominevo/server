/**
 * The `{ addonId }` pin of a collection cap reaches the NAMED in-process provider
 * (planning#939). The hub resolver once had no `getByAddonId`, so the removal-hook
 * read of every addon was answered by the first provider.
 *
 * The specs go through `createHubApi`, the construction `AddonRegistryService.buildBrokerApi`
 * calls, over a REAL `CapabilityRegistry`: a resolver without `getByAddonId` fails them.
 */

import { describe, expect, it, vi } from 'vitest'
import { CapabilityRegistry } from '@dominevo/server/system'
import {
  addonsCapability,
  deviceRemovalHookCapability,
  type AddonApi,
  type IScopedLogger,
} from '@dominevo/types'
import { createHubApi } from '../hub-addon-api.js'

function logger(): IScopedLogger {
  return {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
    withTags: vi.fn().mockReturnThis(),
  }
}

function setup(callerAddonId: string | undefined = 'device-manager'): {
  readonly api: AddonApi
  readonly cleared: string[]
  readonly nextCalls: string[]
} {
  const cleared: string[] = []
  const registry = new CapabilityRegistry(logger())
  registry.ready()
  registry.declareCapability(deviceRemovalHookCapability)
  registry.declareCapability(addonsCapability)
  const hook = (addonId: string, deviceId: number) => ({
    listDeviceData: async () => [{ store: 's', deviceId, count: 1 }],
    onDeviceRemoved: async () => {
      cleared.push(addonId)
      return { counts: { s: 1 } }
    },
  })
  registry.registerProvider('device-removal-hook', 'addon-a', hook('addon-a', 11))
  registry.registerProvider('device-removal-hook', 'addon-b', hook('addon-b', 22))
  registry.registerProvider('addons', 'addons-owner', {
    getLogs: async () => [{ from: 'by-name' }],
  })
  const nextCalls: string[] = []
  const api = createHubApi({
    registry,
    callerAddonId,
    logger: logger(),
    links: [
      () =>
        ({ op }) => {
          nextCalls.push(op.path)
          throw new Error('fell through to next')
        },
    ],
  })
  return { api, cleared, nextCalls }
}

describe('hub ctx.api — collection addonId pin', () => {
  it('each pinned read answers its own provider', async () => {
    const { api } = setup()
    const a = await api.deviceRemovalHook.listDeviceData.query({ addonId: 'addon-a' })
    const b = await api.deviceRemovalHook.listDeviceData.query({ addonId: 'addon-b' })
    expect(a.map((e) => e.deviceId)).toEqual([11])
    expect(b.map((e) => e.deviceId)).toEqual([22])
  })

  it('the anonymous hub client honours the pin too', async () => {
    const { api } = setup(undefined)
    const b = await api.deviceRemovalHook.listDeviceData.query({ addonId: 'addon-b' })
    expect(b.map((e) => e.deviceId)).toEqual([22])
  })

  it('a pinned clear reaches only the named provider', async () => {
    const { api, cleared } = setup()
    await api.deviceRemovalHook.onDeviceRemoved.mutate({
      addonId: 'addon-b',
      deviceId: 22,
      deletedAt: 1,
      providerAddonId: 'x',
    })
    expect(cleared).toEqual(['addon-b'])
  })

  it('an addonId with no local provider falls through to next, not to the first provider', async () => {
    const { api, nextCalls } = setup()
    await expect(
      api.deviceRemovalHook.listDeviceData.query({ addonId: 'addon-missing' }),
    ).rejects.toThrow()
    expect(nextCalls).toHaveLength(1)
  })

  it('a non-collection cap that receives addonId as provider data still resolves by name', async () => {
    const { api, nextCalls } = setup()
    const logs = await api.addons.getLogs.query({ addonId: 'addon-a' })
    expect(logs).toEqual([{ from: 'by-name' }])
    expect(nextCalls).toHaveLength(0)
  })
})
