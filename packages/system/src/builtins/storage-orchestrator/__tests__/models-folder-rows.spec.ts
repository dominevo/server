/**
 * The models rows through the real addon (planning#1693, D1322): the hub asks each node for its
 * folder, serves the figures the node gave, and an agent keeps no rows of its own.
 */
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  type AddonContext,
  createSecretsAccess,
  EventCategory,
  type IStorageCapProvider,
  integrationInstancesCapability,
  type IIntegrationInstancesProvider,
  type NodePinnedRequestOptions,
  readNodePin,
  storageCapability,
  type StorageLocationDeclaration,
} from '@dominevo/types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeFakeKeychain } from '../../sqlite-storage/__tests__/support/records-world.js'
import { StorageOrchestratorAddon } from '../storage-orchestrator.addon.js'
import { seededLocationRecords } from './support/seeded-location-records.js'

const MODELS: StorageLocationDeclaration = {
  id: 'models',
  displayName: 'AI models',
  cardinality: 'single',
  perNode: true,
  whenFull: 'refuse-writes',
}
const silent = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }
const logger = { ...silent, child: () => logger, withTags: () => logger }
const disk = {
  getProviderInfo: async () => ({
    providerId: 'filesystem-storage',
    displayName: 'Disk',
    configSchema: { sections: [] },
    nodeLocal: true,
    shouldSaveDiskSpace: true,
    minFreePercent: 10,
  }),
}
const engine = {
  declareCollection: async () => {},
  query: async () => [],
  insert: async () => {},
  deleteWhere: async () => ({ deleted: 0 }),
}

let root = ''
let addon: StorageOrchestratorAddon | null = null
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'models-rows-'))
})
afterEach(async () => {
  await addon?.shutdown()
  await fs.rm(root, { recursive: true, force: true })
})

async function boot(localNodeId: string, readable = Number.POSITIVE_INFINITY) {
  let atticOnline = true
  let listReads = 0
  const listeners = new Map<string, (event: { readonly data: unknown }) => void>()
  const folderOf = vi.fn(async (_input?: undefined, options?: NodePinnedRequestOptions) => {
    const nodeId = readNodePin(options?.context) ?? 'hub'
    return {
      path: `/${nodeId}/models`,
      totalBytes: nodeId === 'hub' ? 100 : 900,
      freeBytes: nodeId === 'hub' ? 40 : 300,
      volumeId: `${nodeId}:1`,
      heldBytes: nodeId === 'hub' ? 7 : null,
    }
  })
  const collections: Record<string, readonly unknown[]> = {
    'storage-provider': [disk],
    'data-store-provider': [engine],
  }
  const ctx = {
    logger,
    id: 'storage-orchestrator',
    nodeDataDir: root,
    records: await seededLocationRecords([]),
    secrets: createSecretsAccess({ owner: 'storage-orchestrator', transport: makeFakeKeychain() }),
    api: {
      filesystemBrowse: { getModelsFolder: { query: folderOf } },
      nodes: {
        directory: {
          query: async () => {
            listReads += 1
            if (listReads > readable) throw new Error('timeout')
            return {
              nodes: [
                { id: 'hub', name: 'Hub', isHub: true, isOnline: true },
                { id: 'attic', name: 'Attic', isHub: false, isOnline: atticOnline },
                { id: 'shed', name: 'Shed', isHub: false, isOnline: false },
              ],
              complete: true,
            }
          },
        },
      },
    },
    eventBus: {
      emit: vi.fn(),
      subscribe: (
        { category }: { readonly category: string },
        listener: (event: { readonly data: unknown }) => void,
      ) => {
        listeners.set(category, listener)
        return () => {}
      },
    },
    kernel: {
      localNodeId,
      capabilityRegistry: { getCollection: (name: string) => collections[name] ?? [] },
      listStorageLocationDeclarations: () => [[MODELS]],
    },
  }
  addon = new StorageOrchestratorAddon()
  // Documented type boundary: the addon reads only the fields assembled above.
  const result = await addon.initialize(ctx as unknown as AddonContext)
  if (result === undefined || !('providers' in result)) throw new Error('no registrations')
  const provider = (name: string) =>
    result.providers?.find(({ capability }) => capability.name === name)?.provider
  // Documented type boundary: the registration erases the provider type.
  const storage = provider(storageCapability.name) as IStorageCapProvider
  return {
    folderOf,
    models: () => storage.listLocations({ type: 'models' }),
    instances: provider(integrationInstancesCapability.name) as
      | IIntegrationInstancesProvider
      | undefined,
    atticLeaves: () => {
      atticOnline = false
      listeners.get(EventCategory.AgentOffline)?.({ data: { agentId: 'attic' } })
    },
  }
}

it('serves a row per node with the figures of that node', async () => {
  const { models, folderOf } = await boot('hub')
  await vi.waitFor(async () => expect(await models()).toHaveLength(2))
  const [hub, attic] = await models()
  expect(hub).toMatchObject({
    id: 'models:default',
    displayName: 'AI models (Hub)',
    nodeId: 'hub',
    mode: 'active',
    config: { basePath: '/hub/models', minFreeGb: 5 },
    capacity: { totalBytes: 100, availableBytes: 40, volumeId: 'hub:1' },
    owned: { bytes: 7 },
  })
  expect(attic).toMatchObject({
    id: 'models:attic',
    nodeId: 'attic',
    config: { basePath: '/attic/models', minFreeGb: 5 },
    capacity: { totalBytes: 900, availableBytes: 300, volumeId: 'attic:1' },
  })
  // Not counted yet is absent, never zero; and the page read asked nobody again.
  expect(attic).not.toHaveProperty('owned')
  expect(folderOf).toHaveBeenCalledTimes(2)
})

it('keeps the row of a node that left, with its capacity unknown', async () => {
  const { models, atticLeaves } = await boot('hub')
  await vi.waitFor(async () => expect(await models()).toHaveLength(2))
  atticLeaves()
  const attic = (await models()).find((row) => row.nodeId === 'attic')
  expect(attic).toMatchObject({ mode: 'active', capacity: null })
})

it('takes the limit from the form and refuses the switch', async () => {
  const { models, instances } = await boot('hub')
  await vi.waitFor(async () => expect(await models()).toHaveLength(2))
  if (instances === undefined) throw new Error('no instances provider')
  await instances.updateInstance({ id: 'models:attic', values: { minFreeGb: 20 } })
  expect((await models()).find((row) => row.nodeId === 'attic')?.config).toEqual({
    basePath: '/attic/models',
    minFreeGb: 20,
  })
  await expect(
    instances.setInstanceEnabled({ id: 'models:attic', enabled: false }),
  ).rejects.toThrow(/always active/)
  await expect(instances.deleteInstance({ id: 'models:attic' })).rejects.toThrow(
    /cannot be deleted/,
  )
})

it('keeps the row of an online agent when the node list fails after the first read', async () => {
  const { models } = await boot('hub', 1)
  await vi.waitFor(async () => expect(await models()).toHaveLength(2))
  expect((await models()).map((row) => row.displayName)).toEqual([
    'AI models (Hub)',
    'AI models (Attic)',
  ])
})

it('keeps no rows on an agent', async () => {
  const { models, folderOf } = await boot('attic')
  expect(await models()).toEqual([])
  expect(folderOf).not.toHaveBeenCalled()
})
