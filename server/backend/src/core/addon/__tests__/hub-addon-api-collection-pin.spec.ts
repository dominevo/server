/**
 * The `{ addonId }` pin of a collection cap reaches the NAMED in-process provider
 * (planning#939). The hub resolver once had no `getByAddonId`, so the removal-hook
 * read of every addon was answered by the first provider.
 */

import { describe, expect, it } from 'vitest'
import { createHubAddonApi, hubProviderResolver } from '../hub-addon-api.js'

interface HookEntry {
  readonly store: string
  readonly deviceId: number
  readonly count: number
}
interface RemovedInput {
  readonly addonId: string
  readonly deviceId: number
  readonly deletedAt: number
  readonly providerAddonId: string
}
interface HookApi {
  readonly deviceRemovalHook: {
    readonly listDeviceData: { query(input: { addonId: string }): Promise<readonly HookEntry[]> }
    readonly onDeviceRemoved: {
      mutate(input: RemovedInput): Promise<{ readonly counts: Record<string, number> }>
    }
  }
}

function setup(): { readonly api: HookApi; readonly cleared: string[] } {
  const cleared: string[] = []
  const provider = (addonId: string, deviceId: number) => ({
    listDeviceData: async (): Promise<readonly HookEntry[]> => [{ store: 's', deviceId, count: 1 }],
    onDeviceRemoved: async (): Promise<{ counts: Record<string, number> }> => {
      cleared.push(addonId)
      return { counts: { s: 1 } }
    },
  })
  const providers = new Map([
    ['addon-a', provider('addon-a', 11)],
    ['addon-b', provider('addon-b', 22)],
  ])
  const resolver = hubProviderResolver({
    getSingleton: () => null,
    getAllProviders: () => [...providers.values()],
    getProviderByAddonId: (_cap, addonId) => providers.get(addonId) ?? null,
  })
  const api: unknown = createHubAddonApi({ resolver, callerAddonId: 'device-manager', links: [] })
  return { api: api as HookApi, cleared }
}

describe('hub ctx.api — collection addonId pin', () => {
  it('each pinned read answers its own provider', async () => {
    const { api } = setup()
    const a = await api.deviceRemovalHook.listDeviceData.query({ addonId: 'addon-a' })
    const b = await api.deviceRemovalHook.listDeviceData.query({ addonId: 'addon-b' })
    expect(a.map((e) => e.deviceId)).toEqual([11])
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
})
