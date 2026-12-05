/**
 * NetworkPanel — one Zigbee network: its facts, the scan, permit join, the KPI row and the node list,
 * with a node's own sheet on top. The snapshot is polled; nothing here waits on a scan.
 */
import React, { useEffect, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { EmptyState, SkeletonBox } from '@dominevo/viewer-kit'
import type { MeshApi } from './mesh-client.js'
import { meshStats } from './mesh-model.js'
import { JoinSection } from './JoinSection.js'
import { KpiRow } from './KpiRow.js'
import { NodeList } from './NodeList.js'
import { HAS_DATA_LIST, NodeTable } from './NodeTable.js'
import { NodeSheet } from './NodeSheet.js'
import { ScanSection } from './ScanSection.js'
import { ActionButton } from './Z2mUi.js'
import { errorText, useMeshSnapshot } from './use-mesh.js'
import { SCREEN_GUTTER, SPACING } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'

export interface NetworkPanelProps {
  readonly api: MeshApi
  readonly networkId: string
  readonly networkName: string
  /** The picker of several networks, drawn above the panel by the root. */
  readonly header: React.ReactNode
  /**
   * The network's one-line summary (name, channel, PAN), for the root's toolbar subtitle;
   * `null` while the network is unread.
   */
  readonly onSummary?: (line: string | null) => void
}

export function NetworkPanel({
  api,
  networkId,
  networkName,
  header,
  onSummary,
}: NetworkPanelProps): React.JSX.Element {
  const t = useZ2mT()
  const { snapshot, error, clockOffsetMs, reload } = useMeshSnapshot(api, networkId)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [view, setView] = useState<'devices' | 'network'>('devices')

  const readInfo = snapshot?.topology.network
  const facts = [
    readInfo?.name != null && readInfo.name !== '' ? readInfo.name : networkName,
    readInfo?.channel != null ? t('z2m.network.channel', { n: readInfo.channel }) : null,
    readInfo?.panId != null ? t('z2m.network.panId', { panId: readInfo.panId }) : null,
  ].filter((x): x is string => x !== null)
  const summaryLine = snapshot === undefined ? null : facts.join(' · ')
  useEffect(() => {
    onSummary?.(summaryLine)
  }, [onSummary, summaryLine])

  if (error !== null && snapshot === undefined) {
    return (
      <View style={styles.page}>
        {header}
        <EmptyState
          title={t('z2m.network.failed')}
          body={error}
          tone="danger"
          action={{ label: t('z2m.network.retry'), onPress: reload }}
        />
      </View>
    )
  }
  if (snapshot === undefined) {
    return (
      <View style={styles.content}>
        {header}
        <SkeletonBox style={styles.skeleton} />
      </View>
    )
  }

  const { topology, features, join } = snapshot
  const selectedNode = topology.nodes.find((n) => n.nodeKey === selectedKey) ?? null

  const startScan = (): void => {
    setActionError(null)
    api.scanStart(networkId).then(reload, (err: unknown) => setActionError(errorText(err)))
  }

  const summary = (
    <>
      <KpiRow stats={meshStats(topology)} />
      <ScanSection snapshot={snapshot} actionError={actionError} onStart={startScan} />
      {features.supportsJoin ? (
        <JoinSection
          api={api}
          networkId={networkId}
          features={features}
          join={join}
          nodes={topology.nodes}
          clockOffsetMs={clockOffsetMs}
          onChanged={reload}
        />
      ) : null}
    </>
  )

  // The viewer's DataList owns its scrolling, so the devices and the network facts are two views
  // of one network. A build without DataList keeps the single scrolling page.
  const body = HAS_DATA_LIST ? (
    <View style={styles.page}>
      <View style={styles.switchBar}>
        {header}
        <View style={styles.switchRow}>
          <ActionButton
            label={t('z2m.view.devices')}
            tone={view === 'devices' ? 'primary' : 'neutral'}
            onPress={() => setView('devices')}
          />
          <ActionButton
            label={t('z2m.view.network')}
            tone={view === 'network' ? 'primary' : 'neutral'}
            onPress={() => setView('network')}
          />
        </View>
      </View>
      {view === 'devices' ? (
        <NodeTable topology={topology} onSelect={setSelectedKey} />
      ) : (
        <ScrollView contentContainerStyle={styles.content}>{summary}</ScrollView>
      )}
    </View>
  ) : (
    <ScrollView contentContainerStyle={styles.content}>
      {header}
      {summary}
      <NodeList topology={topology} onSelect={setSelectedKey} />
    </ScrollView>
  )

  return (
    <>
      {body}
      {selectedNode === null ? null : (
        <NodeSheet
          api={api}
          networkId={networkId}
          node={selectedNode}
          topology={topology}
          features={features}
          onClose={() => setSelectedKey(null)}
          onChanged={reload}
        />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
  skeleton: { height: 128 },
  switchBar: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SCREEN_GUTTER, gap: SPACING.md },
  switchRow: { flexDirection: 'row', gap: SPACING.md },
})
