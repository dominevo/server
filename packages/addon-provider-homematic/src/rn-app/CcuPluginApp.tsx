/**
 * CcuPluginApp — the root of the Homematic CCU app. It asks which CCUs exist and offers four sections
 * through the kit's `AppSections` (Devices, Rooms, Automations, Overview; it opens on Devices). Each
 * section draws its own `ScreenToolbar`. With several CCUs, the picker is the Settings entry the kit
 * appends; with one there is nothing to choose and no Settings entry. The picked CCU and the open room come back
 * with the app.
 */
import React, { useCallback, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { AppSections, SelectRow, Section, type KitAppSection } from '@dominevo/viewer-kit'
import { z } from 'zod'
import {
  CcuDevicesResultSchema,
  CcuListItemSchema,
  CcuProgramsResultSchema,
} from '../ccu/ccu-schemas.js'
import { useCcuData } from '../ui/use-ccu-data.js'
import { useCcuTrpc } from './ccu-api.js'
import { selectCcu, showsCcuPicker } from './ccu-model.js'
import { CCU_INITIAL_SECTION, CCU_SECTIONS, type CcuSectionId } from './ccu-sections.js'
import { AutomationsSection } from './AutomationsSection.js'
import { CcuRefreshContext, SectionRoot } from './CcuScreens.js'
import type { CcuSession } from './CcuSession.js'
import { BlockSkeleton, Muted, Primary, ReadWarning } from './CcuUi.js'
import { DeviceSheet } from './DeviceSheet.js'
import { DevicesSection } from './DevicesSection.js'
import { OverviewTab } from './OverviewTab.js'
import { RoomsSection } from './RoomsSection.js'
import { SPACING } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'
import { useRememberedChoice } from './use-remembered-choice.js'
import { useRoomPlace } from './use-room-place.js'

const CcuListSchema = z.array(CcuListItemSchema)
const NO_INPUT = {}

export function CcuPluginApp(): React.JSX.Element {
  const t = useCcuT()
  const trpc = useCcuTrpc()
  const ccus = useCcuData(trpc, 'listCcus', NO_INPUT, CcuListSchema)
  const choice = useRememberedChoice('homematic-ccu', 'ccu')
  const roomPlace = useRoomPlace()
  const [openAddress, setOpenAddress] = useState<string | null>(null)
  // Several CCUs wait for the remembered one, so the app does not open on the default first.
  const list =
    ccus.data !== undefined && showsCcuPicker(ccus.data) && !choice.ready ? undefined : ccus.data
  const ccu = list === undefined ? undefined : selectCcu(list, choice.value)
  const integrationId = ccu !== undefined && ccu.connected ? ccu.integrationId : null
  const input = useMemo(() => (integrationId === null ? null : { integrationId }), [integrationId])
  const devices = useCcuData(trpc, 'listCcuDevices', input, CcuDevicesResultSchema)
  const programs = useCcuData(trpc, 'listCcuPrograms', input, CcuProgramsResultSchema)

  const reloadCcus = ccus.reload
  const reloadDevices = devices.reload
  const reloadPrograms = programs.reload
  const refresh = useCallback((): void => {
    reloadCcus()
    reloadDevices()
    reloadPrograms()
  }, [reloadCcus, reloadDevices, reloadPrograms])

  const session: CcuSession | null =
    ccu === undefined || integrationId === null
      ? null
      : {
          trpc,
          integrationId,
          ccuName: ccu.name,
          namesCcu: list !== undefined && showsCcuPicker(list),
          devices,
          programs,
          openDevice: setOpenAddress,
        }

  /** What stands in a section while there is no connected CCU to show. */
  const gate = (title: string): React.JSX.Element => {
    let body: React.ReactNode
    if (ccus.error !== null) {
      body = <ReadWarning title={t('page.loadFailed')} message={ccus.error} onRetry={ccus.reload} />
    } else if (list === undefined) {
      body = <BlockSkeleton />
    } else if (ccu === undefined) {
      body = (
        <View style={styles.stack}>
          <Primary text={t('page.noCcu')} />
          <Muted text={t('page.noCcuHint')} />
        </View>
      )
    } else {
      body = (
        <View style={styles.stack}>
          <Primary text={t('page.notConnected', { name: ccu.name })} />
          <Muted text={t('page.notConnectedHint')} />
        </View>
      )
    }
    return <SectionRoot title={title}>{body}</SectionRoot>
  }

  const render = (id: CcuSectionId): React.ReactElement => {
    const title = t(`app.sections.${id}`)
    if (session === null) return gate(title)
    switch (id) {
      case 'devices':
        return <DevicesSection session={session} />
      case 'rooms':
        return <RoomsSection key={session.integrationId} session={session} place={roomPlace} />
      case 'automations':
        return <AutomationsSection session={session} />
      case 'overview':
        return (
          <SectionRoot title={title}>
            <OverviewTab
              trpc={session.trpc}
              integrationId={session.integrationId}
              onOpenDevice={setOpenAddress}
            />
          </SectionRoot>
        )
    }
  }
  const sections: readonly KitAppSection[] = CCU_SECTIONS.map((section) => ({
    id: section.id,
    label: t(section.labelKey),
    icon: section.icon,
    render: () => render(section.id),
  }))

  const settings =
    list !== undefined && showsCcuPicker(list)
      ? {
          render: () => (
            <Section title={t('page.ccuPicker')}>
              <SelectRow
                label={t('page.ccuPicker')}
                value={ccu?.integrationId ?? ''}
                onChange={(id) => {
                  choice.choose(id)
                  setOpenAddress(null)
                }}
                options={list.map((item) => ({
                  value: item.integrationId,
                  label: item.name,
                }))}
                last
              />
            </Section>
          ),
        }
      : undefined

  const openDevice = devices.data?.devices.find((row) => row.address === openAddress)

  return (
    <CcuRefreshContext.Provider value={refresh}>
      <AppSections
        sections={sections}
        initial={CCU_INITIAL_SECTION}
        stateKey="homematic-ccu"
        {...(settings === undefined ? {} : { settings })}
      />
      {session === null || openDevice === undefined ? null : (
        <DeviceSheet
          trpc={session.trpc}
          integrationId={session.integrationId}
          device={openDevice}
          programs={{ data: programs.data, error: programs.error }}
          onClose={() => setOpenAddress(null)}
          onChanged={devices.reload}
        />
      )}
    </CcuRefreshContext.Provider>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING.md },
})
