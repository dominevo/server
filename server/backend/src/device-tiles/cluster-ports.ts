/**
 * What the widgets read of the cluster, wired to the services of the running hub (planning#1669):
 * the ports behind `node-metric` and `pipeline` values and behind the system summaries.
 *
 * `nodes` is served by the hub itself, so no provider of it is ever in the capability registry: it is
 * built here, once, from the services it needs. What an addon serves is asked of the registry on
 * every read, because an addon comes and goes. What ONE node answers about itself is a call to that
 * node: the registry holds only the provider objects of this process.
 */
import type { CapabilityRegistry } from '@dominevo/server/system'
import type {
  InferProvider,
  INotificationRulesProvider,
  IPipelineOrchestratorProvider,
  IScopedLogger,
  recordingArchiveCapability,
  storageCapability,
} from '@dominevo/types'
import { z } from 'zod'
import { buildNodesProvider, createNodeRootPackageLookup } from '../api/core/cap-providers.js'
import type { AddonRegistryService } from '../core/addon/addon-registry.service.js'
import type { AgentRegistryService } from '../core/agent/agent-registry.service.js'
import type { MoleculerService } from '../core/moleculer/moleculer.service.js'
import type { ServerUpdateService } from '../core/server-update/server-update.service.js'
import {
  type ClusterMetricsReader,
  createClusterMetrics,
  type NodeMetricsPort,
} from './cluster-metrics.js'
import type { HealthPorts } from './health/health-reads.js'
import { heldRead } from './health/held-read.js'
import { REAL_CLOCK, type SharedReadClock } from './shared-read.js'

export interface ClusterPortsDeps {
  readonly registry: CapabilityRegistry
  readonly agentRegistry: AgentRegistryService
  readonly moleculer: MoleculerService
  readonly addonRegistry?: AddonRegistryService
  readonly serverUpdate: ServerUpdateService | null
  readonly figuresOf: HealthPorts['figuresOf']
  readonly logger: IScopedLogger
  /** The real one unless a spec gives another. */
  readonly clock?: SharedReadClock
}

export interface ClusterPorts {
  readonly clusterMetrics: ClusterMetricsReader
  readonly health: HealthPorts
}

/** What is read of a node's own answer, checked here because it comes over the wire. */
const CachedSchema = z.object({ cpu: z.object({ loadAvg: z.array(z.number()) }) }).nullable()
const CurrentSchema = z.object({ diskPercent: z.number().nullable().optional() })

export function clusterPorts(deps: ClusterPortsDeps): ClusterPorts {
  const { registry, agentRegistry, moleculer, addonRegistry, serverUpdate, logger } = deps
  const nodes = buildNodesProvider(
    agentRegistry,
    moleculer,
    addonRegistry,
    createNodeRootPackageLookup(moleculer, serverUpdate),
    logger,
  )
  const clock = deps.clock ?? REAL_CLOCK
  // One held list for the widget values and the summaries.
  const directory = heldRead('nodes', async () => nodes.directory(), { clock, logger })
  // Never gated on the registry: `metrics-provider` is an infrastructure capability, and the hub
  // registers no agent's copy of one of those. The node says itself whether it has it.
  const metricsOf = (nodeId: string): NodeMetricsPort => {
    const ask = (method: string): Promise<unknown> =>
      moleculer.callCapabilityOnNode(nodeId, 'metrics-provider', method, undefined)
    return {
      getCached: async () => CachedSchema.parse(await ask('getCached')),
      getCurrent: async () => CurrentSchema.parse(await ask('getCurrent')),
    }
  }
  return {
    clusterMetrics: createClusterMetrics({
      directory,
      figuresOf: deps.figuresOf,
      metricsOf,
      orchestrator: () =>
        registry.getSingleton<IPipelineOrchestratorProvider>('pipeline-orchestrator') ?? null,
      clock,
      logger,
    }),
    health: {
      standing: () =>
        registry.getSingleton<INotificationRulesProvider>('notification-rules') ?? null,
      directory,
      storage: () =>
        registry.getSingleton<InferProvider<typeof storageCapability>>('storage') ?? null,
      recordings: () =>
        registry.getSingleton<InferProvider<typeof recordingArchiveCapability>>(
          'recording-archive',
        ) ?? null,
      runners: () => [...registry.getProvidersByNode('pipeline-runner').keys()],
      loadOf: (nodeId) =>
        moleculer.callCapabilityOnNode(nodeId, 'pipeline-runner', 'getLocalLoad', undefined),
      figuresOf: deps.figuresOf,
    },
  }
}
