/**
 * NcPluginApp — the root of the Notifications app. It asks the hub who is signed in, derives the role,
 * and offers the sections that role sees (`sectionsFor`) through the kit's `AppSections`: Rules, Targets,
 * Snooze, History (it opens on Rules). Each section draws its own `ScreenToolbar` (`SectionRoot`). The admin part of
 * planning#927 slots in as further `NC_SECTIONS` rows with `minRole: 'admin'`.
 */
import React, { useMemo } from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { AppSections, type KitAppSection } from '@dominevo/viewer-kit'
import { ownTargets, roleOf, sectionsFor, type NcSectionId } from './nc-model.js'
import { useNcBucketNames, useNcCameras, useNcMe, useNcNotifiers } from './nc-api.js'
import { BlockSkeleton, NcRefreshContext, ReadWarning } from './NcUi.js'
import { HistoryTab } from './HistoryTab.js'
import { RulesTab } from './RulesTab.js'
import { SnoozeTab } from './SnoozeTab.js'
import { TargetsTab } from './TargetsTab.js'
import { SCREEN_GUTTER, SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export function NcPluginApp(): React.JSX.Element {
  const t = useNcT()
  const me = useNcMe()
  const cameras = useNcCameras()
  const rows = useNcNotifiers()
  const bucketNames = useNcBucketNames()

  const reloadMe = me.reload
  const reloadCameras = cameras.reload
  const reloadRows = rows.reload
  const refresh = useMemo(
    () => (): void => {
      reloadMe()
      reloadCameras()
      reloadRows()
    },
    [reloadMe, reloadCameras, reloadRows],
  )

  if (me.error !== null) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ReadWarning title={t('app.loadFailed')} message={me.error} onRetry={me.reload} />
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
  const meData = me.data
  // The rows are re-checked against the person's id: a row counts as theirs only when it names them.
  const notifiers = {
    ...rows,
    data: rows.data === undefined ? undefined : ownTargets(rows.data, meData.id),
  }
  const render = (id: NcSectionId): React.ReactElement => {
    switch (id) {
      case 'history':
        return <HistoryTab notifiers={notifiers} bucketNames={bucketNames} cameras={cameras} />
      case 'rules':
        return (
          <RulesTab
            notifiers={notifiers}
            bucketNames={bucketNames}
            cameras={cameras}
            isAdmin={roleOf(meData) === 'admin'}
          />
        )
      case 'targets':
        return <TargetsTab notifiers={notifiers} userId={meData.id} />
      case 'snooze':
        return <SnoozeTab cameras={cameras} me={meData} />
    }
  }
  const sections: readonly KitAppSection[] = sectionsFor(roleOf(meData)).map((s) => ({
    id: s.id,
    label: t(s.labelKey),
    icon: s.icon,
    render: () => render(s.id),
  }))

  return (
    <NcRefreshContext.Provider value={refresh}>
      <AppSections sections={sections} initial="rules" stateKey="notifications" />
    </NcRefreshContext.Provider>
  )
}

const styles = StyleSheet.create({
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
})
