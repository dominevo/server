/**
 * The models folder is never drained and never evicted (planning#1693, D1322), through the real
 * addon with a provider that WOULD delete: both rows are over every limit, and only the recordings
 * are ever asked to give space back.
 */
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  type AddonContext,
  createSecretsAccess,
  type StorageLocationDeclaration,
} from '@dominevo/types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeFakeKeychain } from '../../sqlite-storage/__tests__/support/records-world.js'
import { StorageOrchestratorAddon } from '../storage-orchestrator.addon.js'
import { seededLocationRecords } from './support/seeded-location-records.js'

const DECLARATIONS: readonly StorageLocationDeclaration[] = [
  {
    id: 'models',
    displayName: 'AI models',
    cardinality: 'single',
    perNode: true,
    whenFull: 'refuse-writes',
  },
  { id: 'recordings', displayName: 'Recordings', cardinality: 'multi' },
]
const silent = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }
const logger = { ...silent, child: () => logger, withTags: () => logger }

/** A disk whose floor is above any free space there is: always "breached". */
const disk = {
  getProviderInfo: async () => ({
    providerId: 'filesystem-storage',
    displayName: 'Disk',
    configSchema: { sections: [] },
    nodeLocal: true,
    shouldSaveDiskSpace: true,
    minFreePercent: 99.99,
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
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'models-never-evicted-'))
})
afterEach(async () => {
  await addon?.shutdown()
  vi.useRealTimers()
  await fs.rm(root, { recursive: true, force: true })
})

it.each(['active', 'drain'])('a %s models row is never handed to a provider', async (mode) => {
  const asked = new Set<string>()
  const evictable = {
    getEvictableUsage: async ({ locationId }: { readonly locationId: string }) => {
      asked.add(locationId)
      return { bytes: 1_000_000_000 }
    },
    evict: async ({ locationId }: { readonly locationId: string }) => {
      asked.add(locationId)
      return { reclaimedBytes: 1, exhausted: true }
    },
  }
  const records = await seededLocationRecords(
    ['models', 'recordings'].map((type) => ({
      id: `${type}:default`,
      data: {
        type,
        display_name: type,
        provider_id: 'filesystem-storage',
        // Stored by hand: the save door refuses both `maxUsedGb` and the mode for models.
        config: { basePath: path.join(root, type), maxUsedGb: 0.0001 },
        mode,
        is_system: false,
      },
    })),
  )
  const collections: Record<string, readonly unknown[]> = {
    'storage-provider': [disk],
    'data-store-provider': [engine],
    'storage-evictable': [evictable],
  }
  const ctx = {
    logger,
    id: 'storage-orchestrator',
    nodeDataDir: root,
    records,
    secrets: createSecretsAccess({ owner: 'storage-orchestrator', transport: makeFakeKeychain() }),
    eventBus: { emit: vi.fn(), subscribe: () => () => {} },
    kernel: {
      localNodeId: 'hub',
      capabilityRegistry: { getCollection: (name: string) => collections[name] ?? [] },
      listStorageLocationDeclarations: () => [DECLARATIONS],
    },
  }
  for (const type of ['models', 'recordings']) await fs.mkdir(path.join(root, type))
  addon = new StorageOrchestratorAddon()
  // Documented type boundary: the addon reads only the fields assembled above.
  await addon.initialize(ctx as unknown as AddonContext)
  for (let sweep = 0; sweep < 3; sweep += 1) {
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.waitFor(() => expect(asked).toContain('recordings:default'))
  }
  expect([...asked]).toEqual(['recordings:default'])
})
