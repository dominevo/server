/**
 * `listLocations` tells which disk a location is on and the band the last pressure sweep left it in
 * (planning#1667), through the real addon: a temporary directory on this machine's own disk.
 */
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  type AddonContext,
  createRecordsAccess,
  createSecretsAccess,
  integrationInstancesCapability,
  type IIntegrationInstancesProvider,
  type IStorageCapProvider,
  storageCapability,
  type StorageLocationDeclaration,
} from '@dominevo/types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  makeFakeKeychain,
  makeRecordsWorld,
} from '../../sqlite-storage/__tests__/support/records-world.js'
import { storageOrchestratorRecordKinds } from '../record-kinds.js'
import { StorageOrchestratorAddon } from '../storage-orchestrator.addon.js'

const OWNER = 'storage-orchestrator'
const PROVIDER_ID = 'disk-like'
const FLOOR_PERCENT = 0.001
const DECLARATIONS: readonly StorageLocationDeclaration[] = [
  { id: 'backups', displayName: 'Backups', cardinality: 'multi', access: 'cap-mediated' },
]

const silent = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }
const logger = { ...silent, child: () => logger, withTags: () => logger }

const disk = {
  getProviderInfo: async () => ({
    providerId: PROVIDER_ID,
    displayName: 'Disk-like',
    configSchema: {
      sections: [
        { id: 'c', title: 'Disk', fields: [{ type: 'text', key: 'basePath', label: 'Path' }] },
      ],
    },
    nodeLocal: true,
    shouldSaveDiskSpace: true,
    minFreePercent: FLOOR_PERCENT,
  }),
  testLocation: async () => ({ ok: true }),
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
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'location-pressure-'))
})
afterEach(async () => {
  await addon?.shutdown()
  vi.useRealTimers()
  await fs.rm(root, { recursive: true, force: true })
})

async function boot() {
  const world = makeRecordsWorld()
  await world.provider.init()
  const secrets = createSecretsAccess({ owner: OWNER, transport: makeFakeKeychain() })
  const records = createRecordsAccess({
    owner: OWNER,
    transport: world.transportFor(OWNER),
    secrets,
  })
  await records.declare(storageOrchestratorRecordKinds)
  const collections: Record<string, readonly unknown[]> = {
    'storage-provider': [disk],
    'data-store-provider': [engine],
  }
  const ctx = {
    logger,
    nodeDataDir: root,
    records,
    secrets,
    kernel: {
      localNodeId: 'hub',
      capabilityRegistry: { getCollection: (name: string) => collections[name] ?? [] },
      listStorageLocationDeclarations: () => [DECLARATIONS],
    },
  }
  addon = new StorageOrchestratorAddon()
  // Documented type boundary: the addon reads only the fields assembled above.
  const result = await addon.initialize(ctx as unknown as AddonContext)
  if (result === undefined || !('providers' in result)) throw new Error('no registrations')
  const provider = (name: string) =>
    result.providers?.find(({ capability }) => capability.name === name)?.provider
  // Documented type boundary: the registration erases the provider type.
  return {
    instances: provider(integrationInstancesCapability.name) as IIntegrationInstancesProvider,
    storage: provider(storageCapability.name) as IStorageCapProvider,
  }
}

it('carries the disk at once, and the band with its floor once a sweep has judged it', async () => {
  const { instances, storage } = await boot()
  const { id } = await instances.createInstance({
    name: 'Local',
    kind: 'backups',
    values: { providerId: PROVIDER_ID, [`${PROVIDER_ID}.basePath`]: root },
  })
  const listed = async () => (await storage.listLocations({})).find((one) => one.id === id)
  const { dev } = await fs.stat(root)
  const before = await listed()
  expect(before?.capacity).toMatchObject({ volumeId: `hub:${String(dev)}` })
  // Not judged yet is absent, never "ok".
  expect(before).not.toHaveProperty('pressure')

  await vi.advanceTimersByTimeAsync(60_000)
  await vi.waitFor(async () =>
    expect((await listed())?.pressure).toEqual({ band: 'ok', floorPercent: FLOOR_PERCENT }),
  )
})
