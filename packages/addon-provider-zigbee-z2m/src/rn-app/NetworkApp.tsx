/**
 * NetworkApp — one Zigbee network as the kit's `AppSections`: Devices (the node table, with a node's
 * own sheet on top), Pairing (permit join and who joined; only when the network takes joins) and
 * Network (the KPI row and the scan). The snapshot is polled; nothing here waits on a scan. The
 * picker of several networks is the Settings entry the kit appends.
 */
import React, { useState } from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import {
  AppSections,
  EmptyState,
  Section,
  SelectRow,
  SkeletonBox,
  type KitAppSection,
} from '@dominevo/viewer-kit'
import type { MeshPageNetwork } from '@dominevo/types'
import type { MeshApi } from './mesh-client.js'
import { meshStats } from './mesh-model.js'
import { JoinSection } from './JoinSection.js'
import { KpiRow } from './KpiRow.js'
import { NodeTable } from './NodeTable.js'
import { NodeSheet } from './NodeSheet.js'
import { ScanSection } from './ScanSection.js'
import { Z2mPage } from './Z2mPage.js'
import { errorText, useMeshSnapshot } from './use-mesh.js'
import { sectionsFor, Z2M_INITIAL_SECTION, type Z2mSectionId } from './z2m-sections.js'
import { SCREEN_GUTTER, SPACING } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'
import { BottomInsetSpacer } from './bottom-inset.js'

export interface NetworkAppProps {
  readonly api: MeshApi
  readonly networkId: string
  readonly networkName: string
  /** Every network the addon owns; the Settings entry offers the picker when there are several. */
  readonly networks: readonly MeshPageNetwork[]
  readonly onPick: (networkId: string) => void
  /** Reloads the network list along with this network's snapshot. */
  readonly onReloadNetworks: () => void
}

export function NetworkApp({
  api,
  networkId,
  networkName,
  networks,
  onPick,
  onReloadNetworks,
}: NetworkAppProps): React.JSX.Element {
  const t = useZ2mT()
  const { snapshot, error, clockOffsetMs, reload } = useMeshSnapshot(api, networkId)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const refresh = (): void => {
    onReloadNetworks()
    reload()
  }

  if (snapshot === undefined) {
    // The network's name alone does not say what it is: until it is read the app says so.
    const subtitle = `${networkName} · ${t('z2m.network.unread')}`
    return (
      <Z2mPage title={t('z2m.title')} subtitle={subtitle} onReload={refresh}>
        {error !== null ? (
          <EmptyState
            title={t('z2m.network.failed')}
            body={error}
            tone="danger"
            action={{ label: t('z2m.network.retry'), onPress: reload }}
          />
        ) : (
          <SkeletonBox style={styles.skeleton} />
        )}
      </Z2mPage>
    )
  }

  const { topology, features, join } = snapshot
  const selectedNode = topology.nodes.find((n) => n.nodeKey === selectedKey) ?? null
  const readInfo = topology.network
  // The network's name, channel and PAN ride on every section's toolbar as its quieter line.
  const subtitle = [
    readInfo?.name != null && readInfo.name !== '' ? readInfo.name : networkName,
    readInfo?.channel != null ? t('z2m.network.channel', { n: readInfo.channel }) : null,
    readInfo?.panId != null ? t('z2m.network.panId', { panId: readInfo.panId }) : null,
  ]
    .filter((x): x is string => x !== null)
    .join(' · ')

  const startScan = (): void => {
    setActionError(null)
    api.scanStart(networkId).then(reload, (err: unknown) => setActionError(errorText(err)))
  }

  const render = (id: Z2mSectionId): React.ReactElement => {
    const title = t(`z2m.sections.${id}`)
    switch (id) {
      case 'devices':
        // The kit's DataList owns its scrolling.
        return (
          <Z2mPage title={title} subtitle={subtitle} onReload={refresh}>
            <NodeTable topology={topology} onSelect={setSelectedKey} />
          </Z2mPage>
        )
      case 'pairing':
        return (
          <Z2mPage title={title} subtitle={subtitle} onReload={refresh}>
            <ScrollView contentContainerStyle={styles.content}>
              <JoinSection
                api={api}
                networkId={networkId}
                features={features}
                join={join}
                nodes={topology.nodes}
                clockOffsetMs={clockOffsetMs}
                onChanged={reload}
              />
              <BottomInsetSpacer />
            </ScrollView>
          </Z2mPage>
        )
      case 'network':
        return (
          <Z2mPage title={title} subtitle={subtitle} onReload={refresh}>
            <ScrollView contentContainerStyle={styles.content}>
              <KpiRow stats={meshStats(topology)} />
              <ScanSection snapshot={snapshot} actionError={actionError} onStart={startScan} />
              <BottomInsetSpacer />
            </ScrollView>
          </Z2mPage>
        )
    }
  }
  const sections: readonly KitAppSection[] = sectionsFor(features).map((section) => ({
    id: section.id,
    label: t(section.labelKey),
    icon: section.icon,
    render: () => render(section.id),
  }))

  const settings =
    networks.length > 1
      ? {
          render: () => (
            <Section title={t('z2m.network.pick')}>
              <SelectRow
                label={t('z2m.network.pick')}
                options={networks.map((n) => ({ value: n.id, label: n.name }))}
                value={networkId}
                onChange={onPick}
                last
              />
            </Section>
          ),
        }
      : undefined

  return (
    <>
      <AppSections
        sections={sections}
        initial={Z2M_INITIAL_SECTION}
        stateKey="zigbee-z2m"
        {...(settings === undefined ? {} : { settings })}
      />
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
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
  skeleton: { height: 128, margin: SCREEN_GUTTER },
})
