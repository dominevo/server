import {
  buildMeshPageHandlers,
  type MeshFeatures,
  type MeshJoinState,
  type MeshPageHandlers,
  type MeshPageNetwork,
  type MeshPageNetworkSource,
  type MeshScanTracker,
} from '@dominevo/types'
import type { MatterMeshService } from './matter-mesh.js'

/** What the Matter fabric offers: commissioning has its own flow, removal is a plain decommission. */
export const MATTER_MESH_FEATURES: MeshFeatures = {
  supportsJoin: false,
  supportsRouterJoin: false,
  credentialKinds: [],
  supportsRemove: true,
  supportsForceRemove: false,
  supportsBlock: false,
  maxJoinDurationS: null,
}

const JOIN_CLOSED: MeshJoinState = {
  open: false,
  closesAt: null,
  via: null,
  supportsRouterJoin: false,
}

export type MatterMeshForPage = Pick<
  MatterMeshService,
  'topology' | 'diagnosticsOfNode' | 'refresh' | 'removeNode'
>

export interface MatterMeshPageDeps {
  readonly mesh: MatterMeshForPage
  /** The fabrics the addon holds, with whether the controller is up. */
  readonly networks: () => readonly MeshPageNetwork[]
  readonly scans: MeshScanTracker
  readonly now?: () => number
}

/**
 * The page actions over the Matter fabrics. A fabric is the network; a scan re-reads the mains
 * nodes (`refresh`), run in the background so the request returns at once.
 */
export function buildMatterMeshPageHandlers(deps: MatterMeshPageDeps): MeshPageHandlers {
  const networkOf = (networkId: string): MeshPageNetworkSource | null => {
    if (!deps.networks().some((n) => n.id === networkId)) return null
    return {
      topology: () => deps.mesh.topology(networkId),
      features: () => MATTER_MESH_FEATURES,
      joinState: () => JOIN_CLOSED,
      diagnostics: (nodeKey) => deps.mesh.diagnosticsOfNode(networkId, nodeKey),
      scan: () => deps.mesh.refresh(networkId),
      openJoin: async () => JOIN_CLOSED,
      remove: async (nodeKey, force, block) => {
        // A Thread peer is not a commissioned node: it has no Dominevo device and is refused by name.
        const node = deps.mesh.topology(networkId).nodes.find((n) => n.nodeKey === nodeKey)
        return deps.mesh.removeNode(networkId, node?.deviceId ?? null, nodeKey, { force, block })
      },
    }
  }
  return buildMeshPageHandlers(
    { networks: async () => deps.networks(), network: networkOf },
    deps.scans,
    deps.now,
  )
}
