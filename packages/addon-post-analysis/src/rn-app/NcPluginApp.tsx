/**
 * NcPluginApp — the root of the Notifications app. It asks the hub who is signed in, derives the role,
 * and offers the sections that role sees (`sectionsFor`) through the kit's `AppSections`: History (the Activity timeline on a host that has one), Rules and Settings. It opens on History, or where the launch
 * parameters point (`useNcLaunch`). Each section draws its own `ScreenToolbar` (`SectionRoot`). An admin part
 * slots in as further `NC_SECTIONS` / `NC_SETTINGS_PAGES` rows with `minRole: 'admin'`.
 */
import React, { useCallback, useMemo, useState } from 'react'
import { StyleSheet } from 'react-native'
import { AppSections, type KitAppSection, KitScreenScroll } from '@dominevo/viewer-kit'
import { kitSectionId, ownTargets, roleOf, sectionsFor, type NcSectionId } from './nc-model.js'
import { useNcBucketNames, useNcCameras, useNcMe, useNcNotifiers } from './nc-api.js'
import { BlockSkeleton, NcRefreshContext, ReadWarning } from './NcUi.js'
import { ActivityTab } from './ActivityTab.js'
import { HistoryTab } from './HistoryTab.js'
import { AlarmSettingsPage } from './AlarmSettingsPage.js'
import { PhonePage } from './PhonePage.js'
import { RulesTab } from './RulesTab.js'
import { SettingsTab } from './SettingsTab.js'
import { supportsActivity, supportsPhone } from './nc-kit-gate.js'
import { launchForSettingsPage, launchStateKey, type NcLaunch } from './nc-launch.js'
import { NcJumpContext } from './nc-jump.js'
import type { NcSettingsPageId } from './nc-model.js'
import { useNcLaunch } from './use-nc-launch.js'
import * as kit from '@dominevo/viewer-kit'
import { SCREEN_GUTTER, SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

/** Fixed for the life of the bundle: a viewer does not gain exports while running. */
const HAS_PHONE = supportsPhone(kit)
/** The Activity timeline needs the host's timeline core and media hand-over; an older host keeps the History list. */
const HAS_ACTIVITY = supportsActivity(kit)

export function NcPluginApp(): React.JSX.Element {
  const t = useNcT()
  const me = useNcMe()
  const cameras = useNcCameras()
  const rows = useNcNotifiers()
  const bucketNames = useNcBucketNames()

  const opened = useNcLaunch(me.data === undefined ? 'user' : roleOf(me.data), HAS_PHONE)
  // An in-app jump (a link inside a screen) replaces the place the app was opened at.
  const [jumped, setJumped] = useState<NcLaunch | null>(null)
  const launch = jumped ?? opened
  const jump = useCallback((page: NcSettingsPageId): void => setJumped(launchForSettingsPage(page)), [])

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
      <KitScreenScroll contentContainerStyle={styles.content}>
        <ReadWarning title={t('app.loadFailed')} message={me.error} onRetry={me.reload} />
      </KitScreenScroll>
    )
  }
  if (me.data === undefined) {
    return (
      <KitScreenScroll contentContainerStyle={styles.content}>
        <BlockSkeleton />
      </KitScreenScroll>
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
        return HAS_ACTIVITY ? (
          <ActivityTab
            notifiers={notifiers}
            bucketNames={bucketNames}
            cameras={cameras}
            isAdmin={roleOf(meData) === 'admin'}
            initialRuleId={launch.historyRule}
          />
        ) : (
          <HistoryTab
            notifiers={notifiers}
            bucketNames={bucketNames}
            cameras={cameras}
            isAdmin={roleOf(meData) === 'admin'}
          />
        )
      case 'rules':
        return (
          <RulesTab
            notifiers={notifiers}
            bucketNames={bucketNames}
            cameras={cameras}
            isAdmin={roleOf(meData) === 'admin'}
            initialEdit={launch.rule}
            initialHistory={launch.ruleHistory}
          />
        )
      case 'settings':
        return (
          <SettingsTab
            me={meData}
            notifiers={notifiers}
            cameras={cameras}
            phone={HAS_PHONE}
            initialPage={launch.settingsPage}
            extraPage={(id) => {
              if (id === 'phone') return <PhonePage cameras={cameras} />
              if (id === 'alarm') return <AlarmSettingsPage />
              return null
            }}
          />
        )
    }
  }
  const sections: readonly KitAppSection[] = sectionsFor(roleOf(meData)).map((s) => ({
    id: kitSectionId(s.id),
    label: s.id === 'history' && HAS_ACTIVITY ? t('app.sections.activity') : t(s.labelKey),
    icon: s.icon,
    render: () => render(s.id),
  }))

  return (
    <NcRefreshContext.Provider value={refresh}>
      <NcJumpContext.Provider value={jump}>
        <AppSections
          sections={sections}
          initial={kitSectionId(launch.section ?? 'history')}
          stateKey={launchStateKey(launch)}
        />
      </NcJumpContext.Provider>
    </NcRefreshContext.Provider>
  )
}

const styles = StyleSheet.create({
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
})
