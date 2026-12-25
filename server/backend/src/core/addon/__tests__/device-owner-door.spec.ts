/**
 * The door the device manager makes an addon's default integration through (D1256).
 *
 * Its `ctx.api` is NOT one: the hub half of `integrationInstances.createInstance` never answers in
 * process, so the call goes on to the mesh, which knows nothing of an addon in this process. The hub's
 * own registry holds the wrapped provider, so a create from there writes the registry row AND the
 * record. Both halves are the real ones: `createHubApi`, `registeredProviderFor`,
 * `withInstanceLifecycle`, over a real `CapabilityRegistry` and a real `IntegrationRegistry`.
 */

import type {
  DeviceManagerApi,
  IntegrationInstanceDescription,
  IScopedLogger,
} from '@dominevo/types'
import { TRPCClientError } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { describe, expect, it, vi } from 'vitest'
import { reconcileBlocksIntegration } from '../../../../../../packages/system/src/builtins/core-blocks/blocks-integration.js'
import { blocksIntegrationPorts } from '../../../../../../packages/system/src/builtins/core-blocks/blocks-integration-wiring.js'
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

describe('core-blocks makes the integration its blocks hang from', () => {
  const BLOCKS: IntegrationInstanceDescription = {
    role: 'devices',
    discovery: { mode: 'none', scopedToInstance: false },
    instanceMode: 'single',
    kind: 'blocks',
    canTest: false,
    kinds: [{ id: 'blocks', label: 'Blocks', functionCap: 'core-blocks', role: 'devices' }],
  }

  /** A hub with no Blocks row, over the api the addon really has: a create on it leaves the process. */
  async function blocksWorld() {
    const w = await makeOwnerWorld({}, hubHalf)
    const left: string[] = []
    const api = createHubApi({
      registry: w.registry,
      callerAddonId: 'core-blocks',
      logger: logger(),
      links: [
        () =>
          ({ op }) =>
            observable((observer) => {
              const answer = async (): Promise<unknown> => {
                switch (op.path) {
                  case 'integrations.getByAddonId':
                    return (
                      (await w.integrations.listIntegrations()).find(
                        (i) => i.addonId === 'core-blocks',
                      ) ?? null
                    )
                  case 'deviceManager.listAll':
                    return []
                  default:
                    left.push(op.path)
                    throw new Error(`left the process: ${op.path}`)
                }
              }
              answer().then(
                (data) => {
                  observer.next({ result: { type: 'data', data } })
                  observer.complete()
                },
                (err: unknown) => observer.error(TRPCClientError.from(new Error(String(err)))),
              )
            }),
      ],
    })
    const neverSeeded = async (): Promise<never> => {
      throw new Error('a second record was written')
    }
    const reconcile = () =>
      reconcileBlocksIntegration(
        blocksIntegrationPorts({
          api,
          registry: w.registry,
          logger: logger(),
          // Documented type boundary: `core-blocks` declares no device, so none is reached.
          devices: { getAll: async () => [] } as unknown as DeviceManagerApi,
          localNodeId: 'hub',
          // The create above wrote the record: there is nothing left to seed.
          instances: () => ({ getInstance: async (input) => input, createInstance: neverSeeded }),
        }),
      )
    return { w, left, reconcile }
  }

  it('from zero rows: one fixed row and its record, once, without leaving the process', async () => {
    const { w, left, reconcile } = await blocksWorld()
    const blocks = w.addon('core-blocks', BLOCKS)
    expect(await w.integrations.listIntegrations()).toEqual([])
    const id = await reconcile()
    expect(await w.integrations.listIntegrations()).toMatchObject([
      { id, addonId: 'core-blocks', name: 'Blocks', info: { fixed: true } },
    ])
    expect(blocks.records).toMatchObject([{ id, name: 'Blocks' }])
    expect(await reconcile()).toBe(id)
    expect(blocks.records).toHaveLength(1)
    expect(left).toEqual([])
  })

  it('before its provider is registered it fails, so the armed retry comes back', async () => {
    const { w, reconcile } = await blocksWorld()
    await expect(reconcile()).rejects.toThrow('not registered yet')
    expect(await w.integrations.listIntegrations()).toEqual([])
  })
})
