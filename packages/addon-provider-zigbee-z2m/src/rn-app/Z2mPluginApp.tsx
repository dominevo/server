/**
 * Z2mPluginApp — the root of the Zigbee2MQTT plugin: the networks the addon owns (one per
 * integration) and the one shown, as the kit's sections (`NetworkApp`); the picker of several is the
 * Settings entry. Admin-only: the addon's mesh actions refuse anyone else on the server.
 */
import React, { useState } from 'react'
import { StyleSheet } from 'react-native'
import { EmptyState, SkeletonBox } from '@dominevo/viewer-kit'
import { selectNetwork } from './mesh-model.js'
import { NetworkApp } from './NetworkApp.js'
import { Z2mPage } from './Z2mPage.js'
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
  const api = useMeshApi()
  const { networks, error, reload } = useMeshNetworks(api)
  const [picked, setPicked] = useState<string | null>(null)
  const selected = networks === undefined ? undefined : selectNetwork(networks, picked)

  const page = (children: React.ReactNode): React.JSX.Element => (
    <Z2mPage title={t('z2m.title')} onReload={reload}>
      {children}
    </Z2mPage>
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
  return (
    <NetworkApp
      key={selected.id}
      api={api}
      networkId={selected.id}
      networkName={selected.name}
      networks={networks}
      onPick={setPicked}
      onReloadNetworks={reload}
    />
  )
}

const styles = StyleSheet.create({
  skeleton: { height: 128, margin: SCREEN_GUTTER },
})
