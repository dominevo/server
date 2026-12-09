import { describe, expect, it } from 'vitest'
import {
  createIntegrationAddonResolver,
  type IntegrationLookup,
} from '../integration-addon-resolver'

function registryWith(rows: Record<string, string>): IntegrationLookup {
  return {
    getIntegration: async (id) => {
      const addonId = rows[id]
      return addonId === undefined
        ? null
        : { id, addonId, name: id, enabled: true, info: {}, createdAt: 0, updatedAt: 0 }
    },
  }
}

describe('createIntegrationAddonResolver (planning#1083)', () => {
  it('resolves through a registry that was wired AFTER the resolver was created', async () => {
    let registry: IntegrationLookup | null = null
    const resolve = createIntegrationAddonResolver({
      getIntegrationRegistry: () => registry,
      getIntegrationRegistryUnavailableReason: () => null,
    })
    await expect(resolve('int_0048')).rejects.toThrow(/unavailable/)
    registry = registryWith({ int_0048: 'provider-homematic' })
    expect(await resolve('int_0048')).toBe('provider-homematic')
  })

  it('answers null for an unknown integration', async () => {
    const resolve = createIntegrationAddonResolver({
      getIntegrationRegistry: () => registryWith({}),
      getIntegrationRegistryUnavailableReason: () => null,
    })
    expect(await resolve('int_9999')).toBeNull()
  })
})
