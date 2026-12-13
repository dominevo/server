/**
 * SystemSection — Addons, Logs and Access, as three tabs under one toolbar; an addon or a person opens
 * as a pushed screen. The reads live here, above the tabs and the details, and only the tab on screen
 * asks the hub.
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SegmentedTabs, type TabOption } from '@dominevo/viewer-kit'
import { SCREEN_GUTTER, SPACING } from '../shared/admin-tokens.js'
import { TAB_GLYPH } from '../shared/glyphs.js'
import { useAdminT } from '../shared/use-admin-t.js'
import { AccessTab } from '../system/AccessTab.js'
import { AddonDetailScreen } from '../system/AddonDetailScreen.js'
import { AddonsTab } from '../system/AddonsTab.js'
import { LogsTab } from '../system/LogsTab.js'
import { UserDetailScreen } from '../system/UserDetailScreen.js'
import { useAccessData, useAddonsData } from '../system/system-api.js'

type SystemTab = 'addons' | 'logs' | 'access'
type Pushed =
  | { readonly kind: 'addon'; readonly id: string }
  | { readonly kind: 'user'; readonly id: string }

export function SystemSection(): React.JSX.Element {
  const t = useAdminT()
  const [tab, setTab] = useState<SystemTab>('addons')
  const [pushed, setPushed] = useState<Pushed | null>(null)
  // The Logs tab lists the addons in its filter, so it reads them too.
  const addons = useAddonsData(tab !== 'access')
  const access = useAccessData(tab === 'access')
  const back = (): void => setPushed(null)

  if (pushed?.kind === 'addon') {
    return <AddonDetailScreen addonId={pushed.id} data={addons} onBack={back} />
  }
  if (pushed?.kind === 'user') {
    return <UserDetailScreen userId={pushed.id} data={access} onBack={back} />
  }

  const options: readonly TabOption<SystemTab>[] = [
    { id: 'addons', label: t('system.tabs.addons'), icon: TAB_GLYPH.addons },
    { id: 'logs', label: t('system.tabs.logs'), icon: TAB_GLYPH.logs },
    { id: 'access', label: t('system.tabs.access'), icon: TAB_GLYPH.access },
  ]
  const tabs = (
    <View style={styles.tabs}>
      <SegmentedTabs options={options} value={tab} onChange={setTab} />
    </View>
  )
  if (tab === 'logs') return <LogsTab tabs={tabs} addons={addons.addons} />
  if (tab === 'access') {
    return (
      <AccessTab tabs={tabs} data={access} onOpenUser={(id) => setPushed({ kind: 'user', id })} />
    )
  }
  return (
    <AddonsTab tabs={tabs} data={addons} onOpenAddon={(id) => setPushed({ kind: 'addon', id })} />
  )
}

const styles = StyleSheet.create({
  tabs: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.md },
})
