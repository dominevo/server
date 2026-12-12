/**
 * NetPluginApp — the root of the Net tools app. The app bar (the kit's `AppSections`) holds the general
 * sections, Hosts and Keys (`sectionsFor`): everyone the hub lets in owns their hosts and keys (D1170).
 * Opening a host shows its own bar, Files · Terminal · Tools (`HostWorkspace`). Each section draws its
 * own `ScreenToolbar`.
 */
import React, { useMemo } from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { AppSections, type KitAppSection } from '@dominevo/viewer-kit'
import { HostsTab } from './HostsTab.js'
import { KeysTab } from './KeysTab.js'
import { BlockSkeleton, NetRefreshContext, ReadWarning } from './NetUi.js'
import {
  useBrowsable,
  useHosts,
  useIdentities,
  useKnownHosts,
  useNetMe,
  useNodeDirectory,
} from './net-api.js'
import { sectionsFor, type NetSectionId } from './net-model.js'
import { SCREEN_GUTTER, SPACING } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

export function NetPluginApp(): React.JSX.Element {
  const t = useNetT()
  const me = useNetMe()
  const hosts = useHosts(true)
  const known = useKnownHosts(true)
  const identities = useIdentities(true)
  const directory = useNodeDirectory(true)
  const browsable = useBrowsable()

  const reloads = [
    me.reload,
    hosts.reload,
    known.reload,
    identities.reload,
    directory.reload,
    browsable.reload,
  ]
  const reloadAll = useMemo(
    () => (): void => {
      for (const reload of reloads) reload()
    },
    // The reload callbacks are stable per hook; their identities change only with the hook's key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    reloads,
  )

  if (me.error !== null) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ReadWarning title={t('net.loadFailed')} message={me.error} onRetry={me.reload} />
      </ScrollView>
    )
  }
  if (me.data === undefined) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <BlockSkeleton />
      </ScrollView>
    )
  }

  const render = (id: NetSectionId): React.ReactElement => {
    switch (id) {
      case 'hosts':
        return (
          <HostsTab
            hosts={hosts}
            known={known}
            identities={identities}
            directory={directory}
            browsable={browsable}
            reloadAll={reloadAll}
          />
        )
      case 'keys':
        return <KeysTab hosts={hosts} known={known} identities={identities} reloadAll={reloadAll} />
    }
  }
  const sections: readonly KitAppSection[] = sectionsFor().map((s) => ({
    id: s.id,
    label: t(s.labelKey),
    icon: s.icon,
    render: () => render(s.id),
  }))

  return (
    <NetRefreshContext.Provider value={reloadAll}>
      <AppSections sections={sections} initial="hosts" stateKey="net-tools" />
    </NetRefreshContext.Provider>
  )
}

const styles = StyleSheet.create({
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
})
