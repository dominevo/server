/**
 * Composition of the hub side of node streams (planning#1168): the broker, the
 * `node-streams` cap provider and the `/_kernel/node-stream` upgrade handler,
 * wired to the mesh. Kept out of `main.ts` so the wiring reads in one place.
 */
import {
  createNodeStreamBroker,
  getProcessMeshCertificateRegistry,
  servedHttpsLeafFingerprint,
  type NodeStreamBroker,
} from '@dominevo/server/system'
import type { IScopedLogger } from '@dominevo/types'
import type { LocalNetworkEndpointsSource } from '../hub-cluster-url.js'
import { resolveHubBaseUrl } from '../hub-cluster-url.js'
import {
  createNodeStreamProofVerifier,
  type MeshLeafRegistryView,
} from './node-stream-proof-verifier.js'
import {
  NODE_STREAM_ROUTE,
  createNodeStreamUpgradeHandler,
  type NodeStreamUpgradeHandler,
} from './node-stream-upgrade.js'
import { createNodeStreamsProvider } from './node-streams-provider.js'

/** What the hub side needs from the Moleculer service. */
export interface NodeStreamsMesh {
  readonly nodeId: string
  isNodeOnline(nodeId: string): boolean
  dispatchNodeStreamDial: Parameters<typeof createNodeStreamsProvider>[0]['dispatchDial']
  onNodeGone(listener: (nodeId: string) => void): () => void
}

export interface NodeStreamsHubDeps {
  readonly mesh: NodeStreamsMesh
  readonly logger: IScopedLogger
  readonly httpsPort: number
  readonly localNetwork: () => LocalNetworkEndpointsSource | null
  /** Where recorded mesh leaves are read from; the process registry in production. */
  readonly registry?: () => MeshLeafRegistryView | null
  /** The leaf fingerprint(s) the HTTPS listener serves; the registered listener in production. */
  readonly hubCertPins?: () => readonly string[]
}

export interface NodeStreamsHub {
  readonly broker: NodeStreamBroker
  readonly provider: ReturnType<typeof createNodeStreamsProvider>
  readonly upgrade: NodeStreamUpgradeHandler
  shutdown(): void
}

function servedPins(): readonly string[] {
  const fingerprint = servedHttpsLeafFingerprint()
  return fingerprint === null ? [] : [fingerprint]
}

export function createNodeStreamsHub(deps: NodeStreamsHubDeps): NodeStreamsHub {
  const hubCertPins = deps.hubCertPins ?? servedPins
  const broker = createNodeStreamBroker({
    logger: deps.logger,
    verifyProof: createNodeStreamProofVerifier({
      registry: deps.registry ?? getProcessMeshCertificateRegistry,
      hubCertPins,
    }),
  })
  const stopWatching = deps.mesh.onNodeGone((nodeId) =>
    broker.endSessionsOfNode(nodeId, 'node-offline'),
  )
  const hubDialUrl = async (nodeId: string): Promise<string | null> => {
    // A hub-local end dials its own listener. Every other node uses the address the Network
    // page flags as `internal`: the one an agent already reaches the hub on.
    if (nodeId === deps.mesh.nodeId) return `wss://127.0.0.1:${deps.httpsPort}${NODE_STREAM_ROUTE}`
    try {
      const base = await resolveHubBaseUrl(deps.localNetwork, 'internal')
      return `${base.replace(/^http/, 'ws')}${NODE_STREAM_ROUTE}`
    } catch (cause) {
      deps.logger.warn('node stream: the hub has no internal address to hand out', {
        tags: { nodeId },
        meta: { reason: cause instanceof Error ? cause.message : String(cause) },
      })
      return null
    }
  }
  return {
    broker,
    provider: createNodeStreamsProvider({
      broker,
      logger: deps.logger,
      hubNodeId: deps.mesh.nodeId,
      isNodeOnline: (nodeId) => deps.mesh.isNodeOnline(nodeId),
      hubCertPins,
      hubDialUrl,
      dispatchDial: (nodeId, instruction) => deps.mesh.dispatchNodeStreamDial(nodeId, instruction),
    }),
    upgrade: createNodeStreamUpgradeHandler({ broker, logger: deps.logger }),
    shutdown: () => {
      stopWatching()
      broker.shutdown()
    },
  }
}
