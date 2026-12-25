/**
 * What a device-provider addon that finds its devices on the network owes the hub about whose they
 * are (D1256), run against the addon itself. The hub decides the integration; the addon declares
 * what its integrations are and carries the decision to the device.
 */
import { IntegrationInstanceDescriptionSchema } from '../capabilities/integration-instances.cap.js'
import type { BaseDeviceProvider, DiscoveryCandidate } from '../device/base-device-provider.js'
import type { IDevice } from '../device/device.js'
import type { DeviceConstructor } from '../device/device-context.js'
import type { DeviceType } from '../device/device-type.js'
import type { AddonContext } from '../interfaces/addon.js'
import { makeInMemoryRecords } from '../records/in-memory-records.js'
import { fakeAddonContext } from './fake-addon-context.js'

export interface ProviderOwnershipContract {
  readonly addonId: string
  /** A new instance of the addon. */
  readonly makeAddon: () => BaseDeviceProvider
  /** A device the addon found on the network. */
  readonly candidate: DiscoveryCandidate
}

interface CreatedDevice {
  readonly stableId: string
  /** What the addon registers the device under; undefined = it names none. */
  readonly integrationId: string | undefined
}

interface StartedAddon {
  readonly addon: BaseDeviceProvider
  readonly created: readonly CreatedDevice[]
  readonly describe: () => Promise<unknown>
}

/** The members `BaseDeviceProvider` reads of a device the kernel registered. */
class RegisteredDevice {
  readonly parentDeviceId = null
  readonly online = false
  readonly features = []
  readonly config = { entries: () => [] }
  constructor(
    readonly id: number,
    readonly stableId: string,
    readonly type: DeviceType,
    readonly name: string,
  ) {}
}

/** Test-double boundary: the double carries the members the provider reads. */
function asDevice<T extends IDevice>(device: RegisteredDevice): T {
  return device as unknown as T
}

async function start({
  addonId,
  makeAddon,
  candidate,
}: ProviderOwnershipContract): Promise<StartedAddon> {
  const live: RegisteredDevice[] = []
  const created: CreatedDevice[] = []
  const base = fakeAddonContext({ id: addonId })
  const ctx: AddonContext = {
    ...base,
    records: makeInMemoryRecords(addonId).records,
    kernel: {
      ...base.kernel,
      localNodeId: 'hub',
      devices: {
        ...base.kernel.devices,
        getAll: async () => live.map((device) => asDevice<IDevice>(device)),
        create: async <T extends IDevice>(
          stableId: string,
          _Class: DeviceConstructor<T>,
          _config: Record<string, unknown>,
          _parentDeviceId?: number | null,
          meta?: { readonly integrationId?: string | undefined },
        ): Promise<T> => {
          created.push({ stableId, integrationId: meta?.integrationId })
          const device = new RegisteredDevice(
            live.length + 1,
            stableId,
            candidate.type,
            candidate.suggestedName,
          )
          live.push(device)
          return asDevice<T>(device)
        },
      },
    },
  }
  const addon = makeAddon()
  const result = await addon.initialize(ctx)
  const instances = (result?.providers ?? []).find(
    (registration) => registration.capability.name === 'integration-instances',
  )?.provider
  return {
    addon,
    created,
    describe: async () => {
      const describe: unknown = instances && Reflect.get(instances, 'describe')
      return typeof describe === 'function' ? Reflect.apply(describe, instances, []) : null
    },
  }
}

/** Every way the addon breaks the contract; empty = it keeps it. */
export async function providerOwnershipViolations(
  contract: ProviderOwnershipContract,
): Promise<readonly string[]> {
  return [...(await declarationViolations(contract)), ...(await adoptionViolations(contract))]
}

async function declarationViolations(contract: ProviderOwnershipContract): Promise<string[]> {
  const { describe } = await start(contract)
  const described = IntegrationInstanceDescriptionSchema.safeParse(await describe())
  if (!described.success) return ['the addon does not describe its integrations']
  const { data } = described
  const kinds = data.kinds.filter((kind) => (kind.role ?? data.role) === 'devices')
  const undeclared = kinds
    .filter((kind) => kind.addDevice === undefined)
    .map((kind) => `kind "${kind.id}" does not say how its devices are added (addDevice)`)
  const onlyDirect = kinds.every((kind) => kind.addDevice !== 'children')
  return [
    ...(kinds.length === 0 ? ['no kind of integration brings devices'] : []),
    ...undeclared,
    ...(onlyDirect && data.instanceMode !== 'single'
      ? [
          'the devices are added one by one, so the addon has one integration: instanceMode "single"',
        ]
      : []),
  ]
}

async function adoptionViolations(contract: ProviderOwnershipContract): Promise<string[]> {
  const { candidate } = contract
  const named = await start(contract)
  const first = await named.addon.adoptDiscoveredDevice({ candidate, integrationId: 'int-a' })
  const again = await named.addon.adoptDiscoveredDevice({ candidate, integrationId: 'int-b' })
  const unnamed = await start(contract)
  await unnamed.addon.adoptDiscoveredDevice({ candidate })
  return [
    ...(named.created[0]?.integrationId === 'int-a'
      ? []
      : ['the device is not registered under the integration the hub named']),
    ...(named.created[0]?.stableId === candidate.stableId
      ? []
      : ['the device is registered under another stable id than the one it was found with']),
    ...(named.created.length === 1 && again.id === first.id
      ? []
      : ['a device adopted again is created again']),
    ...(unnamed.created[0]?.integrationId === undefined
      ? []
      : ['the addon chose an integration by itself: with none named, that is for the hub']),
  ]
}
