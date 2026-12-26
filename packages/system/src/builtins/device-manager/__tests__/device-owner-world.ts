/**
 * The world of the device-owner specs (D1256): the real device manager over real sqlite rows, a
 * REAL `CapabilityRegistry` and a REAL `IntegrationRegistry` over records. The addon side is a
 * provider that behaves like a published one: it allocates, pre-seeds and registers the device
 * through the device manager, the way the kernel's `create()` does.
 */
import {
  bareAddonId,
  createRecordsAccess,
  type DeviceFeature,
  type DeviceSummary,
  DeviceType,
  deviceProviderCapability,
  type DiscoveryCandidate,
  type IDeviceManagerProvider,
  type IIntegrationInstancesProvider,
  type IIntegrationsProvider,
  type IntegrationInstance,
  type IntegrationInstanceDescription,
  integrationInstancesCapability,
  type IScopedLogger,
  type OwnedDeviceSummary,
  type RecordsAccess,
} from '@dominevo/types'
import { vi } from 'vitest'
import { CapabilityRegistry } from '../../../kernel/capability-registry.js'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { integrationRegistryRecordKinds } from '../../sqlite-storage/integration-record-kinds.js'
import { IntegrationRegistry } from '../../sqlite-storage/integration-registry.js'
import {
  asDevice,
  FakeDevice,
  type Harness,
  type SetupOptions,
  setup,
} from './device-manager-harness.js'
import { readDeviceRow } from './settings-store-api.js'

/** A cast-like addon as published today: found on the network, nothing to test, several allowed. */
export const DIRECT: IntegrationInstanceDescription = {
  role: 'devices',
  instanceMode: 'multiple',
  kind: 'default',
  canTest: false,
  discovery: { mode: 'lan', scopedToInstance: false },
  kinds: [{ id: 'default', label: 'Cast', functionCap: 'device-provider' }],
}

/** An addon whose integration is an account. */
export const CONNECTION: IntegrationInstanceDescription = {
  role: 'devices',
  instanceMode: 'multiple',
  kind: 'account',
  canTest: true,
  kinds: [{ id: 'account', label: 'Account', functionCap: 'device-provider' }],
}

/** An addon whose integrations bring no device. */
export const SERVICES: IntegrationInstanceDescription = {
  role: 'services',
  instanceMode: 'multiple',
  kind: 'target',
  canTest: false,
  kinds: [{ id: 'target', label: 'Target', functionCap: 'device-provider', role: 'services' }],
}

export interface FakeAddon {
  readonly describe: () => IntegrationInstanceDescription
  /** Ids of the integrations each create was handed; `undefined` = none was. */
  readonly handed: (string | undefined)[]
  /** Every instance create that reached the addon. */
  readonly records: { readonly id?: string | undefined; readonly name: string }[]
  /** The addon drops the id it is handed, as an older published one does. */
  dropsIntegration: boolean
  /** The addon stamps this one of its own, whatever it is handed. */
  stampsOwn: string | null
  /** Children the device brings; registered BEFORE the parent carries an integration. */
  children: readonly string[]
  /** Integrations the addon has not read yet; `silently`: from an addon that cannot say so. */
  unread: { readonly ids: readonly string[]; readonly silently: boolean }
  /** TVs it finds on the network; `null` = it does not look for any. */
  tvs: readonly DiscoveryCandidate[] | null
  /** What the devices it creates can do. */
  features: readonly DeviceFeature[]
  /** The id a device gets from the one it was found under: some addons store another. */
  storesAs: (foundAs: string) => string
  /** What its integrations are, when asked: it can fail or never answer. */
  describing: () => Promise<IntegrationInstanceDescription>
  /** Runs before the addon creates anything. */
  onDiscover: () => Promise<void>
  onCreate: () => Promise<void>
  /** Runs once the device is registered, before the addon answers. */
  afterCreate: () => Promise<void>
}

interface KeptRecords {
  records: RecordsAccess | null
}

export interface OwnerWorld {
  readonly h: Harness
  readonly integrations: IntegrationRegistry
  readonly registry: CapabilityRegistry
  readonly logger: IScopedLogger
  addon(addonId: string, description: IntegrationInstanceDescription): FakeAddon
  adopt(addonId: string, stableId: string, integrationId?: string): Promise<OwnedDeviceSummary>
  /** A device an addon registers by itself, naming no integration. */
  register(addonId: string, stableId: string, parentDeviceId?: number): Promise<number>
  ownerOf(deviceId: number): Promise<string | undefined>
  deviceIds(): Promise<readonly number[]>
  /** The device manager's records, for a restart. */
  readonly kept: KeptRecords
  /** Make the next reads of the integration registry fail. */
  readonly unreadable: { current: boolean }
}

function silentLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

async function makeIntegrations(): Promise<IntegrationRegistry> {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'integration-registry',
    transport: world.transportFor('integration-registry'),
    secrets: null,
  })
  await records.declare(integrationRegistryRecordKinds)
  const registry = new IntegrationRegistry(IntegrationRegistry.recordStoresOf(records))
  await registry.initialize()
  return registry
}

/** What the kernel's `create()` does for a device: reserve, pre-seed, register. */
async function kernelCreate(
  dm: IDeviceManagerProvider,
  h: Harness,
  input: {
    readonly addonId: string
    readonly stableId: string
    readonly integrationId?: string | undefined
    readonly parentDeviceId?: number
    readonly features?: readonly DeviceFeature[]
  },
): Promise<number> {
  const { id } = await dm.allocateDeviceId({ addonId: input.addonId, stableId: input.stableId })
  // A live device is handed back as it is.
  if (h.registry.getById(id) !== null) return id
  if (input.integrationId !== undefined) {
    await dm.setIntegrationId({ deviceId: id, integrationId: input.integrationId })
  }
  h.registry.register(input.addonId, asDevice(new FakeDevice(input.stableId, id)))
  await dm.registerDevice({
    addonId: input.addonId,
    stableId: input.stableId,
    id,
    type: 'generic',
    name: input.stableId,
    parentDeviceId: input.parentDeviceId ?? null,
    features: [...(input.features ?? [])],
    config: {},
  })
  return id
}

/** What the hub puts around an addon's provider before registering it (the backend's own spec). */
export type HubHalf = (
  addonId: string,
  provider: IIntegrationInstancesProvider,
  hub: { readonly registry: CapabilityRegistry; readonly integrations: IntegrationRegistry },
) => unknown

export interface OwnerWorldOptions extends Pick<SetupOptions, 'addonCapabilities' | 'alerts'> {
  /** The hub starts again on what this one stored. */
  readonly restartOf?: OwnerWorld
  /** What the hub's `integrations` provider answers over the registry; default = every row. */
  readonly listed?: (
    integrations: IntegrationRegistry,
  ) => Pick<IIntegrationsProvider, 'list' | 'listRegistered'>
}

export async function makeOwnerWorld(
  names: Readonly<Record<string, string>> = {},
  hubHalf?: HubHalf,
  { restartOf, listed, ...more }: OwnerWorldOptions = {},
): Promise<OwnerWorld> {
  const logger = silentLogger()
  const registry = new CapabilityRegistry(logger)
  registry.ready()
  registry.declareCapability(deviceProviderCapability)
  registry.declareCapability(integrationInstancesCapability)
  const integrations = restartOf?.integrations ?? (await makeIntegrations())
  const answers = listed?.(integrations) ?? {
    list: () => integrations.listIntegrations(),
    listRegistered: () => integrations.listIntegrations(),
  }
  const unreadable = { current: false }
  const kept: KeptRecords = { records: null }
  const h = await setup({
    ...more,
    capabilityRegistry: registry,
    addonNames: names,
    ...(restartOf === undefined ? {} : { persisted: restartOf.h }),
    // The harness makes new records at every start: a restart reads the ones there were.
    wrapRecords: (fresh) => (kept.records = restartOf?.kept.records ?? fresh),
    integrations: async () => {
      if (unreadable.current) throw new Error('registry down')
      return answers.list()
    },
    registeredIntegrations: async () => {
      if (unreadable.current) throw new Error('registry down')
      return answers.listRegistered()
    },
  })

  const addon = (addonId: string, description: IntegrationInstanceDescription): FakeAddon => {
    const fake: FakeAddon = {
      describe: () => description,
      handed: [],
      records: [],
      dropsIntegration: false,
      stampsOwn: null,
      children: [],
      unread: { ids: [], silently: false },
      tvs: null,
      features: [],
      storesAs: (foundAs) => foundAs,
      describing: async () => description,
      onDiscover: async () => {},
      onCreate: async () => {},
      afterCreate: async () => {},
    }
    const create = async (stableId: string, integrationId?: string): Promise<DeviceSummary> => {
      fake.handed.push(integrationId)
      await fake.onCreate()
      const stamped = fake.stampsOwn ?? (fake.dropsIntegration ? undefined : integrationId)
      const id = await kernelCreate(h.provider, h, {
        addonId,
        stableId,
        integrationId: stamped,
        features: fake.features,
      })
      for (const child of fake.children) {
        await kernelCreate(h.provider, h, { addonId, stableId: child, parentDeviceId: id })
      }
      await fake.afterCreate()
      return {
        id,
        stableId,
        addonId,
        type: 'generic',
        name: stableId,
        parentDeviceId: null,
        online: true,
        features: [],
        config: {},
      }
    }
    registry.registerProvider('device-provider', addonId, {
      supportsDiscovery: async () => true,
      getStatus: async () => ({
        connected: true,
        deviceCount: 0,
        ...(fake.tvs === null ? {} : { findsOnNetwork: ['video-player'] }),
      }),
      getDiscoveryModes: async () => [],
      discoverDevices: async () => {
        const seen = fake.tvs ?? []
        await fake.onDiscover()
        return seen
      },
      supportsManualCreation: async () => true,
      adoptDiscoveredDevice: async (input: {
        candidate: { stableId: string }
        integrationId?: string
      }) => create(fake.storesAs(input.candidate.stableId), input.integrationId),
      createDevice: async (input: { config: Record<string, unknown>; integrationId?: string }) =>
        create(String(input.config['stableId']), input.integrationId),
    })
    const instances: IIntegrationInstancesProvider = {
      describe: () => fake.describing(),
      instanceFormSchema: async () => ({ sections: [] }),
      listInstances: async (): Promise<IntegrationInstance[]> =>
        (await integrations.listIntegrations())
          .filter((i) => bareAddonId(i.addonId) === bareAddonId(addonId))
          .map((i) => ({
            id: i.id,
            name: i.name,
            kind: String(i.info['kind'] ?? description.kinds[0]?.id),
            configured: true,
            enabled: i.enabled,
            formValues: {},
            ...(fake.unread.ids.includes(i.id)
              ? {
                  kind: description.kind,
                  addDevice: 'scan' as const,
                  ...(fake.unread.silently ? {} : { kindUnread: true }),
                }
              : {}),
          })),
      getInstance: async () => null,
      createInstance: async (input) => {
        fake.records.push(input)
        // A create takes time: two adoptions at once must not make two.
        await new Promise((resolve) => setTimeout(resolve, 5))
        if (input.id !== undefined) return { id: input.id }
        const row = await integrations.createIntegration({ addonId, name: input.name })
        return { id: row.id }
      },
      updateInstance: async () => ({ ok: true as const }),
      setInstanceEnabled: async () => ({ ok: true as const }),
      deleteInstance: async () => ({ ok: true as const }),
      testInstance: async () => ({ success: true, status: 'validated' }),
    }
    registry.registerProvider(
      'integration-instances',
      addonId,
      hubHalf === undefined ? instances : hubHalf(addonId, instances, { registry, integrations }),
    )
    return fake
  }

  return {
    h,
    integrations,
    registry,
    logger: h.logger,
    addon,
    unreadable,
    kept,
    adopt: (addonId, stableId, integrationId) =>
      h.provider.adoptDevice({
        addonId,
        candidate: {
          stableId,
          type: DeviceType.Generic,
          suggestedName: stableId,
          prefilledConfig: {},
        },
        ...(integrationId === undefined ? {} : { integrationId }),
      }),
    register: (addonId, stableId, parentDeviceId) =>
      kernelCreate(h.provider, h, {
        addonId,
        stableId,
        ...(parentDeviceId === undefined ? {} : { parentDeviceId }),
      }),
    ownerOf: async (deviceId) => {
      const id = (await readDeviceRow(h.settingsStore, deviceId))['integrationId']
      return typeof id === 'string' ? id : undefined
    },
    deviceIds: async () => (await h.provider.listAll({})).map((d) => d.id),
  }
}
