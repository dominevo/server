/**
 * The hub wraps every holder of instances, and a holder of personal rows (notification targets,
 * groups) filters them on the caller the router put in the input. Over the REAL ownership door:
 * a wrap that drops the input turns one person's list into everybody's (planning#1615).
 */
import { IntegrationRegistry } from '@dominevo/server/system'
import {
  createRecordsAccess,
  type IIntegrationInstancesProvider,
  type IntegrationInstance,
  type IScopedLogger,
  scopeInstancesToCaller,
  TARGET_OWNER_KEY,
} from '@dominevo/types'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../../../../../packages/system/src/builtins/sqlite-storage/__tests__/support/records-world.js'
import { integrationRegistryRecordKinds } from '../../../../../../packages/system/src/builtins/sqlite-storage/integration-record-kinds.js'
import {
  deferInstanceLifecycle,
  type InstanceLifecycleDeps,
  withInstanceLifecycle,
} from '../instance-lifecycle.js'

const ADDON = 'notifier-acme'
const ANNA = { userId: 'anna', isAdmin: false }
const ADMIN = { userId: 'boss', isAdmin: true }

function logger(): IScopedLogger {
  const own: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => own,
    withTags: () => own,
  }
  return own
}

function row(id: string, owner: string): IntegrationInstance {
  return { id, name: id, kind: 'dest', configured: true, formValues: { [TARGET_OWNER_KEY]: owner } }
}

function personalHolder(): IIntegrationInstancesProvider {
  const rows = [row('t-anna', 'anna'), row('t-ben', 'ben'), row('t-boss', 'boss')]
  const done = async (): Promise<{ ok: true }> => ({ ok: true })
  return scopeInstancesToCaller(
    {
      describe: async () => ({
        role: 'services',
        instanceMode: 'multiple',
        kind: 'service',
        canTest: false,
        kinds: [{ id: 'dest', label: 'Destination', functionCap: 'notification-output' }],
      }),
      instanceFormSchema: async () => ({ sections: [] }),
      listInstances: async () => rows,
      getInstance: async ({ id }) => rows.find((entry) => entry.id === id) ?? null,
      createInstance: async () => ({ id: 'new' }),
      updateInstance: done,
      setInstanceEnabled: done,
      deleteInstance: done,
    },
    logger(),
  )
}

let registry: IntegrationRegistry

beforeAll(async () => {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'integration-registry',
    transport: world.transportFor('integration-registry'),
    secrets: null,
  })
  await records.declare(integrationRegistryRecordKinds)
  registry = new IntegrationRegistry(IntegrationRegistry.recordStoresOf(records))
  await registry.initialize()
})

const deps: InstanceLifecycleDeps = {
  logger: logger(),
  integrations: () => registry,
  deviceManager: () => null,
  eventBus: { emit: vi.fn() },
  providerFor: () => null,
  holders: () => [],
  manifestRole: () => undefined,
}

const doors = {
  'the hub half': () => withInstanceLifecycle(ADDON, personalHolder(), deps),
  'the deferred wrap, before the hub half exists': () =>
    deferInstanceLifecycle(() => null, logger())(ADDON, personalHolder()),
  'the deferred wrap, once it exists': () =>
    deferInstanceLifecycle(
      () => (addonId, provider) => withInstanceLifecycle(addonId, provider, deps),
      logger(),
    )(ADDON, personalHolder()),
}

const ids = (rows: readonly IntegrationInstance[]): readonly string[] => rows.map((r) => r.id)

describe.each(Object.entries(doors))('personal rows through %s', (_name, door) => {
  it('a person lists their own rows only', async () => {
    expect(ids(await door().listInstances({ caller: ANNA }))).toEqual(['t-anna'])
  })

  it("a person reads nobody else's row by its id", async () => {
    expect(await door().getInstance({ id: 't-ben', caller: ANNA })).toBeNull()
    expect((await door().getInstance({ id: 't-anna', caller: ANNA }))?.id).toBe('t-anna')
  })

  it('an administrator lists every row, and their own when asked for them', async () => {
    expect(await door().listInstances({ caller: ADMIN })).toHaveLength(3)
    expect(ids(await door().listInstances({ caller: ADMIN, mine: true }))).toEqual(['t-boss'])
  })

  it("a person changes, switches and deletes nobody else's row", async () => {
    const target = { id: 't-ben', caller: ANNA }
    await expect(door().updateInstance({ ...target, values: {} })).rejects.toThrow()
    await expect(door().deleteInstance(target)).rejects.toThrow()
    await expect(door().setInstanceEnabled({ ...target, enabled: false })).rejects.toThrow()
  })
})
