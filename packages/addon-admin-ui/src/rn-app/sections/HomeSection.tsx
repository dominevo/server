/**
 * HomeSection — Overview and Nodes, as two tabs under one toolbar; a node opens as a pushed screen.
 * The reads live here, above the tabs and the detail, so switching between them never refetches.
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SegmentedTabs, type TabOption } from '@dominevo/viewer-kit'
import { NodeDetailScreen } from '../home/NodeDetailScreen.js'
import { NodesTab } from '../home/NodesTab.js'
import { OverviewTab } from '../home/OverviewTab.js'
import { useHomeData } from '../home/home-api.js'
import { Screen, ScreenBody, useRefreshAction } from '../shared/AdminUi.js'
import { SCREEN_GUTTER, SPACING } from '../shared/admin-tokens.js'
import { TAB_GLYPH } from '../shared/glyphs.js'
import { useAdminT } from '../shared/use-admin-t.js'

type HomeTab = 'overview' | 'nodes'

export function HomeSection(): React.JSX.Element {
  const t = useAdminT()
  const data = useHomeData()
  const [tab, setTab] = useState<HomeTab>('overview')
  const [nodeId, setNodeId] = useState<string | null>(null)
  const refresh = useRefreshAction(data.reloadAll)

  if (nodeId !== null) {
    return <NodeDetailScreen nodeId={nodeId} data={data} onBack={() => setNodeId(null)} />
  }

  const tabs: readonly TabOption<HomeTab>[] = [
    {
      id: 'overview',
      label: t('home.tabs.overview'),
      icon: TAB_GLYPH.overview,
    },
    { id: 'nodes', label: t('home.tabs.nodes'), icon: TAB_GLYPH.nodes },
  ]
  return (
    <Screen title={t('home.title')} actions={[refresh]}>
      <View style={styles.tabs}>
        <SegmentedTabs options={tabs} value={tab} onChange={setTab} />
      </View>
      <ScreenBody>
        {tab === 'overview' ? (
          <OverviewTab data={data} onOpenNode={setNodeId} />
        ) : (
          <NodesTab data={data} onOpenNode={setNodeId} />
        )}
      </ScreenBody>
    </Screen>
  )
}

const styles = StyleSheet.create({
  tabs: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.md },
})
