/**
 * Z2mPluginApp — the root of the Zigbee2MQTT plugin: the networks the addon owns (one per
 * integration), the picker when there are several, and the panel of the one shown. Admin-only: the
 * addon's mesh actions refuse anyone else on the server.
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  EmptyState,
  SelectRow,
  SkeletonBox,
  ScreenToolbar,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { selectNetwork } from './mesh-model.js'
import { NetworkPanel } from './NetworkPanel.js'
import { useMeshApi, useMeshNetworks } from './use-mesh.js'
import { SCREEN_GUTTER } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'

/** The props the host mounts a plugin root with (host API doc, "Bundle"): the viewer-kit declares no type for them. */
interface PluginRootProps {
  readonly appId: string
  readonly initialPath: string
}

export function Z2mPluginApp(_props: PluginRootProps): React.JSX.Element {
  const t = useZ2mT()
  const { colors } = useKitTheme()
  const api = useMeshApi()
  const { networks, error, reload } = useMeshNetworks(api)
  const [picked, setPicked] = useState<string | null>(null)
  const [line, setLine] = useState<string | null>(null)
  const selected = networks === undefined ? undefined : selectNetwork(networks, picked)
  // The network's name, channel and PAN: a name alone does not say what it is, so it rides on the
  // app's title as the toolbar's quieter line.
  // Until the snapshot is read it says so, rather than showing a name that looks complete.
  const subtitle =
    line ?? (selected === undefined ? '' : `${selected.name} · ${t('z2m.network.unread')}`)

  const page = (children: React.ReactNode): React.JSX.Element => (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <ScreenToolbar
        title={t('z2m.title')}
        subtitle={subtitle === '' ? undefined : subtitle}
        actions={[{ id: 'refresh', icon: 'refresh', label: t('z2m.refresh'), onPress: reload }]}
      />
      {children}
    </View>
  )
  if (error !== null && networks === undefined) {
    return page(
      <EmptyState
        title={t('z2m.network.failed')}
        body={error}
        tone="danger"
        action={{ label: t('z2m.network.retry'), onPress: reload }}
      />,
    )
  }
  if (networks === undefined) {
    return page(<SkeletonBox style={styles.skeleton} />)
  }
  if (selected === undefined) {
    return page(
      <EmptyState title={t('z2m.network.none')} body={t('z2m.network.noneHint')} icon="network" />,
    )
  }
  return page(
    <NetworkPanel
      key={selected.id}
      api={api}
      networkId={selected.id}
      networkName={selected.name}
      onSummary={setLine}
      header={
        networks.length > 1 ? (
          <SelectRow
            label={t('z2m.network.pick')}
            options={networks.map((n) => ({ value: n.id, label: n.name }))}
            value={selected.id}
            onChange={setPicked}
            last
          />
        ) : null
      }
    />,
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  skeleton: { height: 128, margin: SCREEN_GUTTER },
})
