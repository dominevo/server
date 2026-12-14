/**
 * NodesTab — every node the hub knows, the hub first. The list is the cheap directory; the load figures
 * and the version come from the topology and appear when it answers, so a slow cluster walk never holds
 * the list back.
 */
import React from 'react'
import { DataListRow, EmptyState, Section } from '@dominevo/viewer-kit'
import { Note, ReadGate, rowTone } from '../shared/AdminUi.js'
import { MISSING, wholePercent } from '../shared/format.js'
import type { Translate } from '../i18n/index.js'
import { known } from '../shared/read-model.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { HomeData } from './home-api.js'
import { nodeStatus } from './health-model.js'
import type { DirectoryNode, TopologyNode } from './home-schemas.js'
import { BAR_GLYPH, GLYPH } from '../shared/glyphs.js'

export interface NodesTabProps {
  readonly data: HomeData
  readonly onOpenNode: (nodeId: string) => void
}

/** The hub first, then by name. */
export function sortNodes(nodes: readonly DirectoryNode[]): readonly DirectoryNode[] {
  return [...nodes].sort(
    (a, b) => Number(b.isHub) - Number(a.isHub) || a.name.localeCompare(b.name),
  )
}

function loadValues(detail: TopologyNode | null, t: Translate): readonly string[] | undefined {
  if (detail === null || !detail.isOnline) return undefined
  const percent = (value: number | null): string =>
    value === null ? MISSING : `${String(value)} %`
  return [
    t('home.nodes.cpuValue', { value: percent(wholePercent(detail.cpuPercent)) }),
    t('home.nodes.memoryValue', { value: percent(wholePercent(detail.memoryPercent)) }),
  ]
}

export function NodesTab({ data, onOpenNode }: NodesTabProps): React.JSX.Element {
  const t = useAdminT()
  const topology = known(data.topology.state)
  return (
    <ReadGate read={data.directory} label={t('home.nodes.title')} skeletons={3}>
      {(directory) =>
        directory.nodes.length === 0 ? (
          <EmptyState
            icon={BAR_GLYPH.nodes}
            title={t('home.nodes.emptyTitle')}
            body={t('home.nodes.emptyBody')}
          />
        ) : (
          <>
            <Section>
              {sortNodes(directory.nodes).map((node) => {
                const detail = topology?.find((n) => n.id === node.id) ?? null
                const status = nodeStatus(node, detail)
                return (
                  <DataListRow
                    key={node.id}
                    title={node.name}
                    subtitle={detail?.version ?? undefined}
                    thumbnail={{ glyph: node.isHub ? GLYPH.hub : GLYPH.node }}
                    badges={
                      node.isHub ? [{ label: t('home.nodes.hub'), icon: BAR_GLYPH.hub }] : undefined
                    }
                    values={loadValues(detail, t)}
                    status={rowTone(status)}
                    statusLabel={t(`home.status.${status}`)}
                    onPress={() => onOpenNode(node.id)}
                  />
                )
              })}
            </Section>
            {directory.complete ? null : <Note>{t('home.overview.directoryIncomplete')}</Note>}
          </>
        )
      }
    </ReadGate>
  )
}
