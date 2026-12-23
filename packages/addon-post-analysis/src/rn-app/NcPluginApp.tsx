/**
 * NcPluginApp — the root of the Notifications app. It asks the hub who is signed in, derives the role,
 * and offers the sections that role sees (`sectionsFor`) through the kit's `AppSections`: History (the person's inbox), Groups, Rules and Settings. It opens on History, or where the launch
 * parameters point (`useNcLaunch`). Each section draws its own `ScreenToolbar` (`SectionRoot`). An admin part
 * slots in as further `NC_SECTIONS` / `NC_SETTINGS_PAGES` rows with `minRole: 'admin'`.
 */
import React, { useCallback, useMemo, useState } from 'react'
import { StyleSheet } from 'react-native'
import { AppSections, type KitAppSection, KitScreenScroll } from '@dominevo/viewer-kit'
import { kitSectionId, ownTargets, roleOf, sectionsFor, type NcSectionId } from './nc-model.js'
import { useNcCameras, useNcMe, useNcNotifiers } from './nc-api.js'
import { BlockSkeleton, NcRefreshContext, ReadWarning } from './NcUi.js'
import { GroupsTab } from './GroupsTab.js'
import { InboxTab } from './InboxTab.js'
import { HistoryTab } from './HistoryTab.js'
import { AlarmSettingsPage } from './AlarmSettingsPage.js'
import { PhonePage } from './PhonePage.js'
import { RulesTab } from './RulesTab.js'
import { SettingsTab } from './SettingsTab.js'
import { supportsPhone } from './nc-kit-gate.js'
import { launchForSettingsPage, launchStateKey, type NcLaunch } from './nc-launch.js'
import { NcJumpContext } from './nc-jump.js'
import type { NcSettingsPageId } from './nc-model.js'
import { ExportsPage } from './ExportsPage.js'
import { useNcLaunch } from './use-nc-launch.js'
import * as kit from '@dominevo/viewer-kit'
import { SCREEN_GUTTER, SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

/** Fixed for the life of the bundle: a viewer does not gain exports while running. */
const HAS_PHONE = supportsPhone(kit)

export function NcPluginApp(): React.JSX.Element {
  const t = useNcT()
  const me = useNcMe()
  const cameras = useNcCameras()
  const rows = useNcNotifiers()

  const opened = useNcLaunch(me.data === undefined ? 'user' : roleOf(me.data), HAS_PHONE)
  // An in-app jump (a link inside a screen) replaces the place the app was opened at.
  const [jumped, setJumped] = useState<NcLaunch | null>(null)
  const launch = jumped ?? opened
  const jump = useCallback(
    (page: NcSettingsPageId): void => setJumped(launchForSettingsPage(page)),
    [],
  )

  // The group page's "history" link: the History tab opens filtered by that group.
  const [groupHistory, setGroupHistory] = useState<string | null>(null)
  const [groupJump, setGroupJump] = useState(0)
  const openGroupHistory = useCallback((groupId: string): void => {
    setGroupHistory(groupId)
    setGroupJump((n) => n + 1)
  }, [])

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
        return (
          <InboxTab
            cameras={cameras.data}
            initialRef={launch.delivery}
            initialGroupId={groupHistory}
            isAdmin={roleOf(meData) === 'admin'}
          />
        )
      case 'groups':
        return <GroupsTab userId={meData.id} onOpenHistory={openGroupHistory} />
      case 'rules':
        return (
          <RulesTab
            notifiers={notifiers}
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
              if (id === 'phone')
                return <PhonePage cameras={cameras} isAdmin={roleOf(meData) === 'admin'} />
              if (id === 'alarm') return <AlarmSettingsPage />
              if (id === 'deliveries') {
                return (
                  <HistoryTab
                    notifiers={notifiers}
                    cameras={cameras}
                    isAdmin={roleOf(meData) === 'admin'}
                    title={t('app.settings.deliveries')}
                    initialScope="everyone"
                  />
                )
              }
              if (id === 'exports') return (
                  <ExportsPage isAdmin={roleOf(meData) === 'admin'} cameras={cameras} />
                )
              return null
            }}
          />
        )
    }
  }
  const sections: readonly KitAppSection[] = sectionsFor(roleOf(meData)).map((s) => ({
    id: kitSectionId(s.id),
    label: t(s.labelKey),
    icon: s.icon,
    render: () => render(s.id),
  }))

  return (
    <NcRefreshContext.Provider value={refresh}>
      <NcJumpContext.Provider value={jump}>
        <AppSections
          sections={sections}
          initial={kitSectionId(groupJump > 0 ? 'history' : (launch.section ?? 'history'))}
          stateKey={`${launchStateKey(launch)}|g${groupJump}`}
        />
      </NcJumpContext.Provider>
    </NcRefreshContext.Provider>
  )
}

const styles = StyleSheet.create({
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
})
