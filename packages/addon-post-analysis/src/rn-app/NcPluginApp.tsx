/**
 * NcPluginApp — the root of the Notifications app. It asks the hub who is signed in, derives the role,
 * and offers the sections that role sees (`sectionsFor`): rules, snooze, notifiers. The admin part of
 * planning#927 slots in as further `NC_SECTIONS` rows with `minRole: 'admin'`.
 */
import React, { useState } from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { useKitShellHeader } from '@dominevo/viewer-kit'
import { ownTargets, roleOf, sectionsFor, type NcSectionId } from './nc-model.js'
import { useNcCameras, useNcMe, useNcNotifiers } from './nc-api.js'
import { BlockSkeleton, ReadWarning, TabBar } from './NcUi.js'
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
  const [tab, setTab] = useState<NcSectionId>('rules')

  useKitShellHeader({
    form: 'root',
    title: t('app.title'),
    actions: [
      {
        id: 'refresh',
        icon: 'refresh',
        label: t('app.refresh'),
        onPress: () => {
          me.reload()
          cameras.reload()
          rows.reload()
        },
      },
    ],
  })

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
  const sections = sectionsFor(roleOf(me.data))
  const active = sections.some((s) => s.id === tab) ? tab : 'rules'
  // The rows are re-checked against the person's id: a row counts as theirs only when it names them.
  const notifiers = {
    ...rows,
    data: rows.data === undefined ? undefined : ownTargets(rows.data, me.data.id),
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <TabBar
        tabs={sections.map((s) => ({ id: s.id, label: t(s.labelKey) }))}
        active={active}
        onChange={setTab}
      />
      {active === 'rules' ? <RulesTab cameras={cameras} notifiers={notifiers} /> : null}
      {active === 'history' ? <HistoryTab /> : null}
      {active === 'snooze' ? <SnoozeTab cameras={cameras} me={me.data} /> : null}
      {active === 'targets' ? <TargetsTab notifiers={notifiers} userId={me.data.id} /> : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
})
