import {
  buildMeshPageHandlers,
  type MeshPageHandlers,
  type MeshPageNetwork,
  type MeshPageNetworkSource,
  type MeshScanTracker,
} from '@dominevo/types'
import type { Z2mHub } from './z2m-hub.js'
import type { Z2mNodeRemoval } from './z2m-remove.js'
import { requestPermitJoin } from './z2m-join.js'
import {
  buildDiagnostics,
  buildTopology,
  meshSourceFor,
  scanCounts,
  Z2M_MESH_FEATURES,
} from './z2m-mesh.js'

export interface Z2mMeshPageDeps {
  readonly hub: Z2mHub
  readonly removal: Z2mNodeRemoval
  /** The configured integrations (one Zigbee2MQTT server each), with their display name. */
  readonly integrations: () => Promise<readonly { readonly id: string; readonly name: string }[]>
  readonly scans: MeshScanTracker
  readonly now?: () => number
}

/** One integration as the page reads it: the held answers and the actions over its session. */
export function z2mNetworkSource(
  hub: Z2mHub,
  networkId: string,
  removal: Z2mNodeRemoval,
  now: () => number = Date.now,
): MeshPageNetworkSource {
  const source = meshSourceFor(hub, networkId, removal, now)
  return {
    topology: () => buildTopology(source.inputs()),
    features: () => Z2M_MESH_FEATURES,
    joinState: () => source.joinState(),
    diagnostics: (nodeKey) => {
      const inputs = source.inputs()
      return buildDiagnostics(nodeKey, inputs.deviceIdOf(nodeKey), inputs)
    },
    scan: async () => scanCounts((await source.scan()).map),
    openJoin: async (request) => {
      const session = hub.session(networkId)
      if (session === null) throw new Error('the Zigbee2MQTT session is not open')
      return requestPermitJoin(
        hub,
        session,
        {
          seconds: request.durationS,
          ...(request.viaDeviceId === undefined ? {} : { viaDeviceId: request.viaDeviceId }),
          ...(request.credential === undefined ? {} : { credential: request.credential }),
        },
        now,
      )
    },
    rename: async (nodeKey, name, alsoExternal) =>
      (await source.rename(nodeKey, name, alsoExternal)) ?? {
        renamed: false,
        error: `${nodeKey} is not a node of this Zigbee2MQTT network`,
      },
    remove: async (nodeKey, force, block) =>
      (await source.remove(nodeKey, force, block)) ?? {
        removed: false,
        error: `${nodeKey} is not a node of this Zigbee2MQTT network`,
      },
  }
}

/**
 * The page actions over the Zigbee2MQTT servers. An integration is the network. A scan sends the
 * server's `networkmap` request, which walks every router and takes minutes: it runs in the
 * background (the tracker) and the page reads the state from the snapshot.
 */
export function buildZ2mMeshPageHandlers(deps: Z2mMeshPageDeps): MeshPageHandlers {
  const now = deps.now ?? Date.now
  const networks = async (): Promise<readonly MeshPageNetwork[]> =>
    (await deps.integrations()).map((integration) => ({
      id: integration.id,
      name: integration.name,
      connected: deps.hub.session(integration.id)?.connection === 'online',
    }))
  const networkOf = async (networkId: string): Promise<MeshPageNetworkSource | null> => {
    // An integration with no open session (disabled, no host, not connected yet) is still a
    // network of this addon: it reads as offline and empty, never as unknown.
    if (!(await deps.integrations()).some((integration) => integration.id === networkId))
      return null
    return z2mNetworkSource(deps.hub, networkId, deps.removal, now)
  }
  return buildMeshPageHandlers({ networks, network: networkOf }, deps.scans, now)
}
