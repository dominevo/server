import { errMsg, type IScopedLogger } from '@dominevo/types'
import type {
  IDeviceAdoptionProvider,
  AdoptionStatus,
  AdoptionFilter,
  DiscoveredChildDevice,
} from '@dominevo/types'
import type { MatterNodeSnapshot } from './matter-controller.js'
import { buildMatterNodeCandidate } from './matter-discovery.js'

/** Narrow registry surface consumed by the adoption provider. */
export interface MatterAdoptionRegistry {
  /** The live commissioned-node inventory for a broker (or [] when unknown). */
  getNodesForBroker(id: string): readonly MatterNodeSnapshot[]
  list(): readonly { readonly id: string; readonly name: string }[]
  has(id: string): boolean
  /** Re-read a node's structure from the device and refresh what is adopted from it. */
  reinterviewNode(
    brokerId: string,
    nodeId: string,
  ): Promise<{ readonly changed: boolean; readonly rebuiltChildren: number }>
}

export interface MatterAdoptionProviderDeps {
  readonly registry: MatterAdoptionRegistry
  readonly getBrokerIdForIntegration: (integrationId: string) => Promise<string>
  readonly listAdoptedMatter: () => Promise<
    ReadonlyArray<{
      readonly id: number
      readonly config: Record<string, unknown>
    }>
  >
  readonly removeDevice: (camDeviceId: number) => Promise<void>
  readonly findDeviceConfig: (camDeviceId: number) => Promise<Record<string, unknown> | null>
  readonly logger: IScopedLogger
}

/** Single granularity: a whole Matter node adopts as one Container. */
const DEVICES_FILTER: AdoptionFilter = {
  id: 'devices',
  label: 'Devices',
  isDefault: true,
} as const

/** Resolve the adopted Dominevo device id for a (broker, node), or null. */
async function adoptedNodeId(
  brokerId: string,
  nodeId: string,
  listAdoptedMatter: MatterAdoptionProviderDeps['listAdoptedMatter'],
): Promise<number | null> {
  for (const d of await listAdoptedMatter()) {
    if (
      d.config['system'] === 'matter' &&
      d.config['brokerId'] === brokerId &&
      d.config['nodeId'] === nodeId
    ) {
      return d.id
    }
  }
  return null
}

/**
 * Construct the `device-adoption` cap provider for the Matter addon. Pure
 * builder. One broker = one fabric; each commissioned node is a Container
 * candidate whose endpoints are preview accessory children. Commissioning a NEW node is
 * driven through the broker `publish` action, which adopts it as its last step: this provider
 * only lists what is already adopted and releases it.
 */
export function buildMatterAdoptionProvider(
  deps: MatterAdoptionProviderDeps,
): IDeviceAdoptionProvider {
  const {
    registry,
    getBrokerIdForIntegration,
    listAdoptedMatter,
    removeDevice,
    findDeviceConfig,
    logger,
  } = deps

  async function candidatesForBroker(brokerId: string): Promise<DiscoveredChildDevice[]> {
    const nodes = registry.getNodesForBroker(brokerId)
    const out: DiscoveredChildDevice[] = []
    for (const node of nodes) {
      const adoptedDeviceId = await adoptedNodeId(brokerId, node.nodeId, listAdoptedMatter)
      // A commissioned node is adopted by the commissioning itself: one that is not (a leftover
      // of a failed adoption) is not offered, it would be a device without entities.
      if (adoptedDeviceId === null) continue
      out.push(buildMatterNodeCandidate({ node, adoptedDeviceId }))
    }
    return out
  }

  return {
    listCandidateFilters: async () => ({ filters: [DEVICES_FILTER] }),

    listCandidates: async ({ integrationId, page, pageSize }) => {
      const brokerId = await getBrokerIdForIntegration(integrationId)
      const candidates = await candidatesForBroker(brokerId)
      return { candidates, totalCount: candidates.length, page, pageSize }
    },

    getCandidate: async ({ integrationId, childNativeId }) => {
      const brokerId = await getBrokerIdForIntegration(integrationId)
      const candidates = await candidatesForBroker(brokerId)
      return candidates.find((c) => c.childNativeId === childNativeId) ?? null
    },

    getStatus: async () => {
      try {
        let candidateCount = 0
        for (const broker of registry.list()) {
          candidateCount += (await candidatesForBroker(broker.id)).length
        }
        const adopted = await listAdoptedMatter()
        const adoptedCount = adopted.filter((d) => d.config['system'] === 'matter').length
        return {
          lastDiscoveryAt: Date.now(),
          candidateCount,
          adoptedCount,
          lastError: null,
        } satisfies AdoptionStatus
      } catch (err: unknown) {
        logger.warn('matter adoption: getStatus failed', {
          meta: { error: errMsg(err) },
        })
        return {
          lastDiscoveryAt: null,
          candidateCount: 0,
          adoptedCount: 0,
          lastError: errMsg(err),
        } satisfies AdoptionStatus
      }
    },

    refresh: async ({ integrationId }) => {
      const brokerId = await getBrokerIdForIntegration(integrationId)
      const candidates = await candidatesForBroker(brokerId)
      const adopted = await listAdoptedMatter()
      const adoptedCount = adopted.filter(
        (d) => d.config['system'] === 'matter' && d.config['brokerId'] === brokerId,
      ).length
      return {
        lastDiscoveryAt: Date.now(),
        candidateCount: candidates.length,
        adoptedCount,
        lastError: null,
      } satisfies AdoptionStatus
    },

    adopt: async ({ integrationId, childNativeIds }) => {
      // Commissioning adopts the node by itself once its interview landed; there is no
      // commissioned-but-unadopted resting state to pick from.
      logger.warn('matter adopt refused: nodes are adopted automatically when commissioned', {
        meta: {
          integrationId,
          childNativeIds,
          reason: 'manual-adopt-unsupported',
        },
      })
      throw new Error(
        'matter adopt: Matter nodes are adopted automatically when they are commissioned',
      )
    },

    release: async ({ camDeviceId }) => {
      await removeDevice(camDeviceId)
    },

    resync: async ({ camDeviceId }) => {
      const cfg = await findDeviceConfig(camDeviceId)
      if (cfg === null) throw new Error(`matter resync: device ${camDeviceId} not found`)
      if (cfg['system'] !== 'matter') {
        throw new Error(`matter resync: device ${camDeviceId} is not a Matter device`)
      }
      const brokerId = String(cfg['brokerId'])
      if (!registry.has(brokerId)) {
        throw new Error(`matter resync: broker ${brokerId} no longer connected`)
      }
      const result = await registry.reinterviewNode(brokerId, String(cfg['nodeId']))
      logger.info('matter resync: node re-interviewed', {
        tags: { deviceId: camDeviceId },
        meta: { brokerId, nodeId: cfg['nodeId'], ...result },
      })
      return result
    },
  }
}
