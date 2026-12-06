/**
 * mesh-table — the node list as a headless table definition: what the search reads, which chips
 * filter, which columns sort. Pure (no React, no host module): the screen hands it to
 * `useDataTable` and the viewer's `DataList` draws the result.
 *
 * The default sort is the list's historic order (`sortNodes`): offline first, then unknown, then
 * online, alphabetical inside each — what needs attention leads.
 */
import type { MeshNode } from '@dominevo/types'
import type { TableDefinition, TableSortState } from '@dominevo/ui-library/headless'
import { nodeState } from './mesh-model.js'

/** Labels the definition needs from the app's translator; the keys are resolved by the caller. */
export interface NodeTableLabels {
  readonly name: string
  readonly status: string
  readonly lqi: string
  readonly lastRead: string
  readonly role: string
  readonly state: string
  readonly vendor: string
}

export const NODE_FILTER_ROLE = 'role'
export const NODE_FILTER_STATE = 'state'
export const NODE_FILTER_VENDOR = 'vendor'

/** Offline first, then unknown, then online. */
function attentionRank(node: MeshNode): number {
  return node.online === false ? 0 : node.online === null ? 1 : 2
}

/** The vendor a node shows: the server's table first, else what the device reports about itself. */
export function vendorOf(node: MeshNode): string | null {
  const vendor = node.vendor ?? node.manufacturer ?? null
  return vendor === null || vendor.trim() === '' ? null : vendor.trim()
}

export const NODE_DEFAULT_SORT: TableSortState = {
  columnKey: 'status',
  dir: 'asc',
}

export function buildNodeTable(labels: NodeTableLabels): TableDefinition<MeshNode> {
  return {
    columns: [
      {
        id: 'status',
        label: labels.status,
        mobile: 'keep',
        sortable: true,
        value: (n) => attentionRank(n),
        compare: (a, b) => attentionRank(a) - attentionRank(b) || a.label.localeCompare(b.label),
      },
      {
        id: 'name',
        label: labels.name,
        mobile: 'primary',
        sortable: true,
        text: (n) => n.label,
        value: (n) => n.label.toLowerCase(),
      },
      {
        id: 'lqi',
        label: labels.lqi,
        mobile: 'keep',
        sortable: true,
        value: (n) => n.lqi,
      },
      {
        id: 'lastRead',
        label: labels.lastRead,
        mobile: 'detail',
        sortable: true,
        value: (n) => n.lastReadAt,
      },
    ],
    rowKey: (n) => n.nodeKey,
    searchFields: [
      { id: 'name', text: (n) => n.label },
      {
        id: 'model',
        text: (n) => [n.model ?? '', n.modelId ?? '', n.description ?? ''].join(' '),
      },
      {
        id: 'vendor',
        text: (n) => [n.vendor ?? '', n.manufacturer ?? ''].join(' '),
      },
      { id: 'ieee', text: (n) => n.nodeKey },
    ],
    filters: [
      {
        kind: 'enum',
        id: NODE_FILTER_ROLE,
        label: labels.role,
        values: (n) => [n.role],
      },
      {
        kind: 'enum',
        id: NODE_FILTER_STATE,
        label: labels.state,
        values: (n) => [nodeState(n.online)],
        options: ['online', 'offline', 'unknown'],
      },
      {
        kind: 'enum',
        id: NODE_FILTER_VENDOR,
        label: labels.vendor,
        values: (n) => {
          const vendor = vendorOf(n)
          return vendor === null ? [] : [vendor]
        },
      },
    ],
    defaultSort: NODE_DEFAULT_SORT,
  }
}
