/**
 * The door the device manager makes an addon's default integration through (D1256).
 *
 * Its `ctx.api` is NOT one: the hub half of `integrationInstances.createInstance` never answers in
 * process, so the call goes on to the mesh, which knows nothing of an addon in this process. The hub's
 * own registry holds the wrapped provider, so a create from there writes the registry row AND the
 * record. Both halves are the real ones: `createHubApi`, `registeredProviderFor`,
 * `withInstanceLifecycle`, over a real `CapabilityRegistry` and a real `IntegrationRegistry`.
 */
import { describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import {
  DIRECT,
  type HubHalf,
  makeOwnerWorld,
} from '../../../../../../packages/system/src/builtins/device-manager/__tests__/device-owner-world.js'
import { createHubApi } from '../hub-addon-api.js'
import { withInstanceLifecycle } from '../instance-lifecycle.js'
import { registeredProviderFor } from '../instance-links.service.js'

const CAST = 'provider-cast'

function logger(): IScopedLogger {
  const log: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => log,
    withTags: () => log,
  }
  return log
}

/** What `AddonRegistryService` puts around a provider it registers. */
const hubHalf: HubHalf = (addonId, provider, { registry, integrations }) =>
  registeredProviderFor('integration-instances', provider, registry, {
    addonId,
    wrap: (id, inner) =>
      withInstanceLifecycle(id, inner, {
        logger: logger(),
        integrations: () => integrations,
        deviceManager: () => null,
        eventBus: { emit: vi.fn() },
        providerFor: () => inner,
        holders: () => [],
        manifestRole: () => undefined,
      }),
  })

describe('the device manager makes the default integration of an addon', () => {
  it('through the hub registry: one row, one record under its id, one owned device', async () => {
    const w = await makeOwnerWorld({ [CAST]: 'Cast' }, hubHalf)
    const cast = w.addon(CAST, DIRECT)
    const device = await w.adopt(CAST, 'tv-1')
    const rows = await w.integrations.listIntegrations()
    expect(rows).toMatchObject([{ addonId: CAST, name: 'Cast' }])
    expect(cast.records).toMatchObject([{ id: rows[0]?.id, name: 'Cast' }])
    expect(await w.ownerOf(device.id)).toBe(rows[0]?.id)
  })

  it('its ctx.api does not answer the same create in process', async () => {
    const w = await makeOwnerWorld({}, hubHalf)
    const cast = w.addon(CAST, DIRECT)
    const next: string[] = []
    const api = createHubApi({
      registry: w.registry,
      callerAddonId: 'device-manager',
      logger: logger(),
      links: [
        () =>
          ({ op }) => {
            next.push(op.path)
            throw new Error('left the process')
          },
      ],
    })
    await expect(
      api.integrationInstances.createInstance.mutate({ addonId: CAST, name: 'Cast' }),
    ).rejects.toThrow()
    expect(next).toEqual(['integrationInstances.createInstance'])
    expect(cast.records).toEqual([])
    expect(await w.integrations.listIntegrations()).toEqual([])
  })
})
