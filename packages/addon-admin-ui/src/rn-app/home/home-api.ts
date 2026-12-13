/**
 * home-api — the Home section's hub reads and writes, each a cap method that already exists.
 * The node list comes from `nodes.directory` (cheap, from the hub's memory); the machine, load and
 * runners come from `nodes.topology`, which asks every node and can take tens of seconds, so it has its
 * own longer deadline and the screens draw the list without waiting for it.
 */
import { useCapMutation, type KitMutationResult } from '@dominevo/viewer-kit'
import { useAdminRead, type AdminRead } from '../shared/admin-read.js'
import {
  parseNodeDirectory,
  parsePackageUpdates,
  parseServerStatus,
  parseStorageLocations,
  parseTopology,
  type NodeDirectory,
  type PackageUpdate,
  type ServerStatus,
  type StorageLocation,
  type TopologyNode,
} from './home-schemas.js'

const NO_INPUT = {}
const DIRECTORY_REFRESH_MS = 30_000
const STATUS_REFRESH_MS = 30_000
/** While an update runs, the node's status is read this often to see it come back on the target. */
const STATUS_REFRESH_WHILE_UPDATING_MS = 5_000
const TOPOLOGY_DEADLINE_MS = 90_000
const TOPOLOGY_STALE_MS = 30_000
const SLOW_READ_DEADLINE_MS = 30_000
const UPDATES_STALE_MS = 60_000

export interface HomeData {
  readonly directory: AdminRead<NodeDirectory>
  readonly topology: AdminRead<readonly TopologyNode[]>
  readonly hubStatus: AdminRead<ServerStatus>
  readonly updates: AdminRead<readonly PackageUpdate[]>
  readonly locations: AdminRead<readonly StorageLocation[]>
  readonly reloadAll: () => void
}

export function useHomeData(): HomeData {
  const directory = useAdminRead('nodes', 'directory', undefined, parseNodeDirectory, {
    refetchIntervalMs: DIRECTORY_REFRESH_MS,
  })
  const topology = useAdminRead('nodes', 'topology', undefined, parseTopology, {
    deadlineMs: TOPOLOGY_DEADLINE_MS,
    staleTimeMs: TOPOLOGY_STALE_MS,
  })
  const hubStatus = useNodeServerStatus(null, true, false)
  const updates = useAdminRead('addons', 'listUpdates', NO_INPUT, parsePackageUpdates, {
    deadlineMs: SLOW_READ_DEADLINE_MS,
    staleTimeMs: UPDATES_STALE_MS,
  })
  const locations = useAdminRead('storage', 'listLocations', NO_INPUT, parseStorageLocations, {
    deadlineMs: SLOW_READ_DEADLINE_MS,
  })
  const reloadAll = (): void => {
    directory.reload()
    topology.reload()
    hubStatus.reload()
    updates.reload()
    locations.reload()
  }
  return { directory, topology, hubStatus, updates, locations, reloadAll }
}

/** The hub is the unpinned provider; any other node is reached by its id. */
export function nodeRouting(nodeId: string | null): { readonly nodeId: string } | undefined {
  return nodeId === null ? undefined : { nodeId }
}

/** One node's server status. `nodeId` `null` is the hub. Not asked of an offline node (`enabled` false). */
export function useNodeServerStatus(
  nodeId: string | null,
  enabled: boolean,
  updating: boolean,
): AdminRead<ServerStatus> {
  return useAdminRead(
    'serverManagement',
    'getServerPackageStatus',
    nodeRouting(nodeId),
    parseServerStatus,
    {
      enabled,
      refetchIntervalMs: updating ? STATUS_REFRESH_WHILE_UPDATING_MS : STATUS_REFRESH_MS,
    },
  )
}

export type NodeActionInput = { readonly nodeId?: string }

/** Restart the node's server process, same version. One-shot. */
export function useRestartServer(): KitMutationResult<unknown, NodeActionInput> {
  return useCapMutation<NodeActionInput, unknown>('serverManagement', 'restartServer')
}

/** Install the latest server version on the node and restart it. Answers once the version is installed. */
export function useApplyServerUpdate(): KitMutationResult<unknown, NodeActionInput> {
  return useCapMutation<NodeActionInput, unknown>('serverManagement', 'applyServerUpdate')
}
