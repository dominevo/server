/**
 * CcuPluginApp — the root of the Homematic CCU app. It asks which CCUs exist, shows a picker only
 * when there is more than one, and offers the tabs: Overview, Devices, Programs, Pairing.
 */
import React, { useMemo, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { SelectRow, useKitShellHeader } from '@dominevo/viewer-kit'
import {
  CcuDevicesResultSchema,
  CcuListItemSchema,
  CcuProgramsResultSchema,
} from '../ccu/ccu-schemas.js'
import { z } from 'zod'
import { useCcuData } from '../ui/use-ccu-data.js'
import { useCcuTrpc } from './ccu-api.js'
import { CCU_TABS, selectCcu, showsCcuPicker, type CcuTabId } from './ccu-model.js'
import { BlockSkeleton, Muted, Primary, ReadWarning, TabBar } from './CcuUi.js'
import { DevicesTab } from './DevicesTab.js'
import { HAS_DATA_LIST } from './DeviceTable.js'
import { HeatingTab } from './HeatingTab.js'
import { LinksTab } from './LinksTab.js'
import { OverviewTab } from './OverviewTab.js'
import { PairingTab } from './PairingTab.js'
import { ProgramsTab } from './ProgramsTab.js'
import { RoomsTab } from './RoomsTab.js'
import { SCREEN_GUTTER, SPACING } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'

const CcuListSchema = z.array(CcuListItemSchema)
const NO_INPUT = {}

export function CcuPluginApp(): React.JSX.Element {
  const t = useCcuT()
  const trpc = useCcuTrpc()
  const ccus = useCcuData(trpc, 'listCcus', NO_INPUT, CcuListSchema)
  const [picked, setPicked] = useState<string | null>(null)
  const [tab, setTab] = useState<CcuTabId>('overview')
  const [openAddress, setOpenAddress] = useState<string | null>(null)
  const ccu = ccus.data === undefined ? undefined : selectCcu(ccus.data, picked)
  const integrationId = ccu !== undefined && ccu.connected ? ccu.integrationId : null
  const input = useMemo(() => (integrationId === null ? null : { integrationId }), [integrationId])
  const devices = useCcuData(trpc, 'listCcuDevices', input, CcuDevicesResultSchema)
  const programs = useCcuData(trpc, 'listCcuPrograms', input, CcuProgramsResultSchema)

  useKitShellHeader({
    form: 'root',
    title: t('app.title'),
    actions: [
      {
        id: 'refresh',
        icon: 'refresh',
        label: t('app.refresh'),
        onPress: () => {
          ccus.reload()
          devices.reload()
          programs.reload()
        },
      },
    ],
  })

  const openDevice = (address: string | null): void => {
    if (address !== null) setTab('devices')
    setOpenAddress(address)
  }

  let body: React.ReactNode
  if (ccus.error !== null) {
    body = <ReadWarning title={t('page.loadFailed')} message={ccus.error} onRetry={ccus.reload} />
  } else if (ccus.data === undefined) {
    body = <BlockSkeleton />
  } else if (ccu === undefined) {
    body = (
      <View style={styles.stack}>
        <Primary text={t('page.noCcu')} />
        <Muted text={t('page.noCcuHint')} />
      </View>
    )
  } else if (integrationId === null) {
    body = (
      <View style={styles.stack}>
        <Primary text={t('page.notConnected', { name: ccu.name })} />
        <Muted text={t('page.notConnectedHint')} />
      </View>
    )
  } else if (tab === 'overview') {
    body = <OverviewTab trpc={trpc} integrationId={integrationId} onOpenDevice={openDevice} />
  } else if (tab === 'devices') {
    body = (
      <DevicesTab
        trpc={trpc}
        integrationId={integrationId}
        devices={devices}
        programs={{ data: programs.data, error: programs.error }}
        openAddress={openAddress}
        onOpen={setOpenAddress}
      />
    )
  } else if (tab === 'programs') {
    body = (
      <ProgramsTab
        trpc={trpc}
        integrationId={integrationId}
        data={programs.data}
        error={programs.error}
        reload={programs.reload}
      />
    )
  } else if (tab === 'links') {
    body = <LinksTab trpc={trpc} integrationId={integrationId} />
  } else if (tab === 'heating') {
    body = <HeatingTab trpc={trpc} integrationId={integrationId} />
  } else if (tab === 'rooms') {
    body = <RoomsTab trpc={trpc} integrationId={integrationId} />
  } else {
    body = <PairingTab trpc={trpc} integrationId={integrationId} />
  }

  const chrome = (
    <>
      {ccus.data !== undefined && showsCcuPicker(ccus.data) ? (
        <SelectRow
          label={t('page.ccuPicker')}
          value={ccu?.integrationId ?? ''}
          onChange={(id) => {
            setPicked(id)
            setOpenAddress(null)
          }}
          options={ccus.data.map((item) => ({ value: item.integrationId, label: item.name }))}
          last
        />
      ) : null}
      <TabBar
        tabs={CCU_TABS.map((entry) => ({ id: entry.id, label: t(entry.labelKey) }))}
        active={tab}
        onChange={setTab}
      />
    </>
  )

  // The devices list is the viewer's DataList, which scrolls by itself: the tab bar stays above it
  // instead of inside a page scroll. Every other tab, and a build without DataList, scrolls as one page.
  if (HAS_DATA_LIST && tab === 'devices' && integrationId !== null) {
    return (
      <View style={styles.page}>
        <View style={styles.chrome}>{chrome}</View>
        {body}
      </View>
    )
  }
  return (
    <ScrollView
      contentContainerStyle={styles.content}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
    >
      {chrome}
      {body}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  chrome: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SCREEN_GUTTER, gap: SPACING['2xl'] },
  content: { padding: SCREEN_GUTTER, gap: SPACING['2xl'] },
  stack: { gap: SPACING.md },
})
