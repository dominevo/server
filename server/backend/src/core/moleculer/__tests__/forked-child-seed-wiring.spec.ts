/**
 * A forked addon seeds its own integration through `ctx.api.integrationInstances.createInstance`
 * (planning#993). The REAL wiring, no fake of the transport under test: a real `LocalChildRegistry`
 * with two children that provide `integration-instances` (a decoy registered FIRST, then the
 * seeding addon), the real `createParentUnownedCallHandler` with `pinnedCollectionCall` over a real
 * `CapabilityRegistry`, and the seeding addon's provider wrapped by the real `withInstanceLifecycle`
 * over the real `IntegrationRegistry`.
 *
 * Three defects, one spec each:
 *   1. an UNPINNED create from a child went to the first sibling child providing the cap;
 *   2. a PINNED create reached the provider with no caller stamp (the stamp lives on `CapCallInput`,
 *      never in the args), so the seed was refused as "not the addon it seeds";
 *   3. an unpinned create is refused with a typed reason, never routed to a first provider.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CapabilityRegistry,
  createLocalTransport,
  createParentUnownedCallHandler,
  HubNodeRegistry,
  IntegrationRegistry,
  LocalChildRegistry,
  type LocalTransportClient,
} from '@dominevo/server/system'
import {
  createRecordsAccess,
  integrationInstancesCapability,
  type IIntegrationInstancesProvider,
  type IntegrationInstance,
  type IScopedLogger,
} from '@dominevo/types'
import type { ServiceBroker } from 'moleculer'
import { integrationRegistryRecordKinds } from '../../../../../../packages/system/src/builtins/sqlite-storage/integration-record-kinds.js'
import { makeRecordsWorld } from '../../../../../../packages/system/src/builtins/sqlite-storage/__tests__/support/records-world.js'
import {
  addonPinOf,
  pinnedCollectionCall,
  unpinnedInstancesCreateRefusal,
} from '../../../api/trpc/cap-router-runtime.js'
import { withInstanceLifecycle } from '../../addon/instance-lifecycle.js'

const CAP = 'integration-instances'
const SEEDER = 'provider-reolink'
const DECOY = 'provider-decoy'

const nid = (): string => `seed-wiring-${process.pid}-${Math.random().toString(36).slice(2)}`

function silentLogger(): IScopedLogger {
  const noop = vi.fn()
  return {
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    child: () => silentLogger(),
    withTags: () => silentLogger(),
  } as unknown as IScopedLogger
}

interface Wiring {
  readonly parent: LocalChildRegistry
  readonly seeder: { call(args: Record<string, unknown>): Promise<unknown> }
  readonly decoy: { call(args: Record<string, unknown>): Promise<unknown> }
  readonly integrations: IntegrationRegistry
  readonly clients: LocalTransportClient[]
  readonly warn: ReturnType<typeof vi.fn>
}

async function wire(): Promise<Wiring> {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'integration-registry',
    transport: world.transportFor('integration-registry'),
    secrets: null,
  })
  await records.declare(integrationRegistryRecordKinds)
  const integrations = new IntegrationRegistry(IntegrationRegistry.recordStoresOf(records))
  await integrations.initialize()

  const stored = new Map<string, IntegrationInstance>()
  const raw: IIntegrationInstancesProvider = {
    describe: async () => ({
      role: 'devices',
      instanceMode: 'multiple',
      kind: 'default',
      canTest: false,
      kinds: [{ id: 'default', label: 'Reolink', functionCap: 'device-provider' }],
    }),
    instanceFormSchema: async () => ({ sections: [] }),
    listInstances: async () => [...stored.values()],
    getInstance: async ({ id }) => stored.get(id) ?? null,
    createInstance: async ({ id, name, kind }) => {
      if (id === undefined) throw new Error('createInstance needs an id')
      stored.set(id, { id, name, kind: kind ?? 'default', configured: false, formValues: {} })
      return { id }
    },
    updateInstance: async () => ({ ok: true as const }),
    setInstanceEnabled: async () => ({ ok: true as const }),
    deleteInstance: async ({ id }) => {
      stored.delete(id)
      return { ok: true as const }
    },
    testInstance: async () => ({ success: true, status: 'validated' }),
  }
  const warn = vi.fn()
  const wrapped = withInstanceLifecycle(SEEDER, raw, {
    logger: silentLogger(),
    integrations: () => integrations,
    deviceManager: () => ({
      repairOwnership: async () => ({ status: 'answered', assigned: [], failed: [], left: [] }),
      removeByIntegration: async () => ({ removed: 0, failed: [] }),
    }),
    eventBus: { emit: vi.fn() },
    providerFor: () => raw,
    holders: () => [],
    manifestRole: () => undefined,
  })

  const registry = new CapabilityRegistry(silentLogger())
  registry.ready()
  registry.declareCapability(integrationInstancesCapability)
  registry.registerProvider(CAP, DECOY, { createInstance: async () => ({ servedBy: DECOY }) })
  registry.registerProvider(CAP, SEEDER, wrapped)

  const nodeId = nid()
  const parent = new LocalChildRegistry({
    server: createLocalTransport().createServer(nodeId),
    logger: { info: vi.fn(), warn },
    unpinnedCallRefusal: (capName, method, hints) =>
      unpinnedInstancesCreateRefusal(registry, capName, method, hints),
    isAddonPinnedCall: (capName, method, hints) =>
      addonPinOf(registry, capName, method, hints) !== null,
    onUnownedCall: createParentUnownedCallHandler({
      getResolver: () => null,
      broker: {} as ServiceBroker,
      nodeRegistry: {} as HubNodeRegistry,
      callPinnedCollection: (capName, method, args) =>
        pinnedCollectionCall(registry, capName, method, args),
    }),
  })
  await parent.start()

  const clients: LocalTransportClient[] = []
  const connect = async (childId: string, answer: unknown) => {
    const client = createLocalTransport().createClient(nodeId)
    clients.push(client)
    const channel = await client.connect()
    channel.onRequest(async () => answer)
    await channel.request({
      kind: 'register',
      childId,
      caps: [{ capName: CAP, mode: 'collection', addonId: childId }],
    })
    return channel
  }
  // The decoy registers FIRST: an unpinned call lands on it.
  const decoyChannel = await connect(DECOY, { servedBy: DECOY })
  const channel = await connect(SEEDER, { servedBy: SEEDER })
  const callFrom =
    (from: typeof channel) =>
    (args: Record<string, unknown>): Promise<unknown> =>
      from.request({ kind: 'cap-call-out', capName: CAP, method: 'createInstance', args })
  return {
    parent,
    integrations,
    clients,
    warn,
    seeder: { call: callFrom(channel) },
    decoy: { call: callFrom(decoyChannel) },
  }
}

describe('a forked addon seeds its own integration', () => {
  let w: Wiring
  beforeEach(async () => {
    w = await wire()
  })
  afterEach(async () => {
    for (const c of w.clients) await c.close()
    await w.parent.close()
  })

  const seed = { name: 'Reolink', kind: 'default', seed: { info: {} } }

  it('a pinned seed reaches the pinned provider, stamped by the transport', async () => {
    const out = await w.seeder.call({ ...seed, addonId: SEEDER })
    expect(out).toMatchObject({ id: expect.any(String) })
    const rows = await w.integrations.listIntegrations()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ addonId: SEEDER, name: 'Reolink' })
  })

  it('the stamp is the connection the call arrived on: another addon cannot seed for it, a claimed stamp changes nothing', async () => {
    await expect(w.decoy.call({ ...seed, addonId: SEEDER, callerAddonId: SEEDER })).rejects.toThrow(
      /may seed its own integration/,
    )
    expect(await w.integrations.listIntegrations()).toHaveLength(0)
    const out = await w.seeder.call({ ...seed, addonId: SEEDER, callerAddonId: DECOY })
    expect(out).toMatchObject({ id: expect.any(String) })
  })

  it('an unpinned create is refused with a typed reason, never answered by the first provider', async () => {
    await expect(w.seeder.call(seed)).rejects.toThrow(/addonId required/)
    expect(await w.integrations.listIntegrations()).toHaveLength(0)
    expect(w.warn).toHaveBeenCalledWith(
      expect.stringContaining('unpinned'),
      expect.objectContaining({ tags: expect.objectContaining({ addonId: SEEDER }) }),
    )
  })
})
