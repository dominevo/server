/**
 * What `reconcileBlocksIntegration` runs on in the hub process.
 *
 * The CREATE goes through the hub's own capability registry, not `ctx.api`: the in-process api does
 * not answer `integrationInstances.createInstance`, it sends it on to the mesh, which knows nothing
 * of an addon in this process. The registry holds the provider WITH its hub half (the registry row,
 * then the record), the same door the device manager uses (D1256).
 */
import {
  type AddonApi,
  CORE_BLOCKS_ADDON_ID,
  type DeviceManagerApi,
  type ICapabilityRegistry,
  type IIntegrationInstancesProvider,
  type IScopedLogger,
  type SeedableInstances,
  seedInstanceOnce,
} from '@dominevo/types'
import type { BlocksIntegrationPorts } from './blocks-integration.js'

export interface BlocksIntegrationWiring {
  readonly api: Pick<AddonApi, 'integrations' | 'deviceManager'>
  readonly registry: Pick<ICapabilityRegistry, 'getProviderByAddon'> | undefined
  readonly logger: IScopedLogger
  readonly devices: DeviceManagerApi
  readonly localNodeId: string | undefined
  /** The addon's own instance records. Throws while they are not built. */
  readonly instances: () => SeedableInstances
}

export function blocksIntegrationPorts(wiring: BlocksIntegrationWiring): BlocksIntegrationPorts {
  const { api } = wiring
  return {
    logger: wiring.logger,
    devices: wiring.devices,
    localNodeId: wiring.localNodeId,
    getIntegration: async (addonId) => api.integrations.getByAddonId.query({ addonId }),
    createIntegration: async ({ name, info }) => createBlocksIntegration(wiring, name, info),
    updateIntegration: async ({ id, info }) => {
      await api.integrations.update.mutate({ id, info, skipRestart: true })
    },
    // THE OWNER FILTER IS LOAD-BEARING. `core-blocks` declares no devices, so every row this
    // returns under the shared integration is a withdrawal candidate — omit the filter and the
    // sweep would delete every block-declared device on the cluster.
    listOwnDevices: async () => api.deviceManager.listAll.query({ addonId: CORE_BLOCKS_ADDON_ID }),
    // The integration keeps a name-only instance record under its registry id. A seed never
    // overwrites, so an existing install gains the record once and keeps it afterwards. Not
    // initialised is a refusal the bounded arm retry sees and logs, never a silent skip.
    seedInstance: async (seed) => {
      await seedInstanceOnce(wiring.instances(), seed)
    },
  }
}

async function createBlocksIntegration(
  wiring: BlocksIntegrationWiring,
  name: string,
  info: Record<string, unknown>,
): Promise<{ readonly id: string }> {
  const instances = wiring.registry?.getProviderByAddon<IIntegrationInstancesProvider>(
    'integration-instances',
    CORE_BLOCKS_ADDON_ID,
  )
  // The provider is registered once the addon is up: the arm retry comes back.
  if (instances === null || instances === undefined) {
    throw new Error('core-blocks: its integration-instances provider is not registered yet')
  }
  // A seed is accepted only from the addon it seeds; there is no transport here to stamp who asks.
  const seed = { name, seed: { info }, callerAddonId: CORE_BLOCKS_ADDON_ID }
  const { id } = await instances.createInstance(seed)
  return { id }
}
