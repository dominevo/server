/**
 * The AI models folder of a node, as the Storage page reads it (D1322). PURE. The system keeps one
 * row per node; its limit refuses new downloads and never deletes. A figure nobody measured is
 * `null`, and a node is offline only when the node list answered and says so (D315, D393).
 */
import {
  gbToBytes,
  MODELS_LOCATION_TYPE,
  type NodeDirectory,
  type StorageLocation,
} from '@dominevo/types'
import type { PanelRow } from '../instances/instances-model'
import { resolveLocationMode } from './location-mode'

const HUB_NODE_ID = 'hub'

/**
 * `short`: no new model fits under the limit. `unknown`: the disk was not read. `removed`: the node
 * was taken out of the cluster, which disables its row.
 */
export type ModelsFolderState = 'ready' | 'short' | 'unknown' | 'offline' | 'removed'

export interface ModelsFolderFacts {
  readonly state: ModelsFolderState
  /** The node's name, or its id while the node list does not name it. */
  readonly nodeName: string
  readonly path: string | null
  readonly heldBytes: number | null
  readonly freeBytes: number | null
  readonly limitBytes: number | null
}

export function isModelsRow(row: PanelRow): boolean {
  return row.kind === 'instance' && row.kindId === MODELS_LOCATION_TYPE
}

/** The rows of the nodes stay together, after the locations an administrator made. */
export function modelsRowsLast(rows: readonly PanelRow[]): readonly PanelRow[] {
  return [...rows.filter((row) => !isModelsRow(row)), ...rows.filter(isModelsRow)]
}

function stateOf(
  online: boolean | undefined,
  freeBytes: number | null,
  limitBytes: number | null,
): ModelsFolderState {
  if (online === false) return 'offline'
  if (freeBytes === null) return 'unknown'
  // At the limit nothing fits either: every model needs some room above it.
  return limitBytes !== null && freeBytes <= limitBytes ? 'short' : 'ready'
}

export function modelsFolderFacts(
  location: StorageLocation,
  directory: NodeDirectory | undefined,
): ModelsFolderFacts {
  const nodeId = location.nodeId ?? HUB_NODE_ID
  const node = directory?.nodes.find((one) => one.id === nodeId)
  const path = location.config['basePath']
  const limit = location.config['minFreeGb']
  const freeBytes = location.capacity?.availableBytes ?? null
  const limitBytes = typeof limit === 'number' && Number.isFinite(limit) ? gbToBytes(limit) : null
  return {
    state:
      resolveLocationMode(location) === 'disabled'
        ? 'removed'
        : stateOf(node?.isOnline, freeBytes, limitBytes),
    nodeName: node?.name ?? nodeId,
    path: typeof path === 'string' && path !== '' ? path : null,
    heldBytes: location.owned?.bytes ?? null,
    freeBytes,
    limitBytes,
  }
}
