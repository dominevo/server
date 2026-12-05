/**
 * NetworkPanel — one Zigbee network: its facts, the scan, permit join, the KPI row and the node list,
 * with a node's own sheet on top. The snapshot is polled; nothing here waits on a scan.
 */
import React, { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { EmptyState, SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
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
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'

export interface NetworkPanelProps {
  readonly api: MeshApi
  readonly networkId: string
  readonly networkName: string
  /** The picker of several networks, drawn above the panel by the root. */
  readonly header: React.ReactNode
}

export function NetworkPanel({
  api,
  networkId,
  networkName,
  header,
}: NetworkPanelProps): React.JSX.Element {
  const t = useZ2mT()
  const { colors } = useKitTheme()
  const { snapshot, error, clockOffsetMs, reload } = useMeshSnapshot(api, networkId)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [view, setView] = useState<'devices' | 'network'>('devices')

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
  const info = topology.network
  const selectedNode = topology.nodes.find((n) => n.nodeKey === selectedKey) ?? null
  const facts = [
    info?.channel != null ? t('z2m.network.channel', { n: info.channel }) : null,
    info?.panId != null ? t('z2m.network.panId', { panId: info.panId }) : null,
  ].filter((x): x is string => x !== null)

  const startScan = (): void => {
    setActionError(null)
    api.scanStart(networkId).then(reload, (err: unknown) => setActionError(errorText(err)))
  }

  const summary = (
    <>
      <View style={styles.titleBlock}>
        <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={1}>
          {info?.name != null && info.name !== '' ? info.name : networkName}
        </Text>
        <Text style={[styles.facts, { color: colors.foregroundMuted }]}>
          {facts.length > 0 ? facts.join(' · ') : t('z2m.network.unread')}
        </Text>
      </View>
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
  titleBlock: { gap: SPACING.xs },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  facts: { fontSize: TYPOGRAPHY.size.sm },
})
