/**
 * NodeTable — the network's devices as the viewer's `DataList`: search, filter chips (type, state,
 * vendor), a sort sheet and a thumbnail of the product picture. The rows are the node list's rows
 * (state, role, parent router, link quality); the order a user has not touched is `sortNodes`'s.
 * An app build without `DataList` keeps the plain `NodeList` (see `HAS_DATA_LIST`).
 */
import React, { useMemo } from 'react'
import { StyleSheet, Text } from 'react-native'
import { DataList, DataListRow, type DataListStatusTone } from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import type { MeshNode, MeshTopology } from '@dominevo/types'
import { lqiTone, nodeState, parentLabelOf, roleKey, type NodeState } from './mesh-model.js'
import { useLqiColor } from './KpiRow.js'
import { TYPOGRAPHY } from './z2m-tokens.js'
import {
  buildNodeTable,
  NODE_FILTER_ROLE,
  NODE_FILTER_STATE,
  type NodeTableLabels,
} from './mesh-table.js'
import { useThumbnail } from './use-thumbnail.js'
import { useZ2mT } from './use-z2m-t.js'

/** False on an app build older than the `DataList` kit export: the screen keeps the plain list. */
export const HAS_DATA_LIST = typeof DataList === 'function' && typeof DataListRow === 'function'

const STATE_TONE: Readonly<Record<NodeState, DataListStatusTone>> = {
  online: 'success',
  offline: 'danger',
  unknown: 'neutral',
}

export interface NodeTableProps {
  readonly topology: MeshTopology
  readonly onSelect: (nodeKey: string) => void
}

export function NodeTable({ topology, onSelect }: NodeTableProps): React.JSX.Element {
  const t = useZ2mT()
  const thumbnailFor = useThumbnail()
  const lqiColor = useLqiColor()
  const labels = useMemo<NodeTableLabels>(
    () => ({
      name: t('z2m.table.name'),
      status: t('z2m.table.status'),
      lqi: t('z2m.table.lqi'),
      lastRead: t('z2m.table.lastRead'),
      role: t('z2m.table.role'),
      state: t('z2m.table.state'),
      vendor: t('z2m.table.vendor'),
    }),
    [t],
  )
  const definition = useMemo(() => buildNodeTable(labels), [labels])
  const table = useDataTable(definition, topology.nodes)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )

  const optionLabel = (filterId: string, value: string): string | undefined => {
    if (filterId === NODE_FILTER_ROLE) return t(`z2m.role.${value}`)
    if (filterId === NODE_FILTER_STATE) return t(`z2m.state.${value}`)
    return undefined
  }

  return (
    <DataList
      table={table}
      sortColumns={sortColumns}
      keyExtractor={(node: MeshNode) => node.nodeKey}
      searchPlaceholder={t('z2m.table.search')}
      optionLabel={optionLabel}
      emptyText={t('z2m.nodes.none')}
      renderRow={(node: MeshNode) => {
        const state = nodeState(node.online)
        const parent = parentLabelOf(topology, node)
        const subtitle = [
          t(roleKey(node.role)),
          parent === null ? null : t('z2m.nodes.parent', { parent }),
        ]
          .filter((x): x is string => x !== null)
          .join(' · ')
        return (
          <DataListRow
            title={node.label}
            subtitle={subtitle}
            thumbnail={thumbnailFor(node.imageRef, 'radio')}
            trailing={
              <Text style={[styles.lqi, { color: lqiColor(lqiTone(node.lqi)) }]}>
                {node.lqi === null ? t('z2m.unknown') : t('z2m.table.lqiValue', { lqi: node.lqi })}
              </Text>
            }
            status={STATE_TONE[state]}
            statusLabel={t(`z2m.state.${state}`)}
            onPress={() => onSelect(node.nodeKey)}
          />
        )
      }}
    />
  )
}

const styles = StyleSheet.create({
  lqi: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.bold },
})
