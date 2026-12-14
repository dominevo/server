/**
 * DeviceDetailScreen — one device, as the web device page shows it on a phone: a header that stays
 * (what serves it, its kind, status and badges), its actions behind the toolbar's `⋯`, and the tabs
 * Overview, Logs, Events and State. A pushed screen: the section selector is hidden and Back returns
 * to where the operator came from (the list, or the device they opened this one from).
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { EmptyState, SegmentedTabs, useKitIsAdmin, type TabOption } from '@dominevo/viewer-kit'
import {
  ReadGate,
  Screen,
  ScreenBody,
  usePushedScreen,
  useRefreshAction,
} from '../shared/AdminUi.js'
import { SCREEN_GUTTER, SPACING } from '../shared/admin-tokens.js'
import { BAR_GLYPH, TAB_GLYPH } from '../shared/glyphs.js'
import { known } from '../shared/read-model.js'
import { useToolbarLogo } from '../shared/ToolbarLogo.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { RowContext } from './DeviceList.js'
import { useCameraSwitches, useLinkedDevices, type DevicesData } from './devices-api.js'
import { childrenByParent, kindLabel } from './devices-model.js'
import type { DeviceRow } from './devices-schemas.js'
import { useCameraLive } from './detail/CameraStats.js'
import { DeviceConfigTab } from './detail/ConfigTab.js'
import {
  useAdminLink,
  useDeviceAggregate,
  useDeviceBindings,
  useDeviceRecord,
  useIdentityLinks,
  useIntegrationRows,
  useOwnerUsers,
  usePowerStatus,
  useStateSnapshot,
  useStreamStats,
} from './detail/detail-api.js'
import {
  DeviceEventsTab,
  DeviceLogsTab,
  DeviceStateTab,
  hasDeviceEvents,
} from './detail/DetailTabs.js'
import {
  batteryBadge,
  networkLinkBadge,
  ownerLabel,
  resolveDeviceIntegration,
  restartTargetName,
} from './detail/device-header-model.js'
import { showsConfigTab } from './detail/device-config-model.js'
import { DeviceHeader } from './detail/DeviceHeader.js'
import { OverviewTab, type OverviewReads } from './detail/OverviewTab.js'
import { useDeviceMenu } from './detail/use-device-menu.js'

export interface DeviceDetailScreenProps {
  readonly deviceId: number
  readonly data: DevicesData
  readonly onBack: () => void
  readonly onOpen: (deviceId: number) => void
}

type DetailTab = 'overview' | 'config' | 'logs' | 'events' | 'state'
/** The capability whose binding means the device has a web interface to link to. */
const CAP_ADMIN_LINK = 'device-admin-link'

/** What the header and the menu need of a device that may not be known yet. */
const NO_DEVICE: DeviceRow = {
  id: -1,
  stableId: '',
  addonId: '',
  type: '',
  name: '',
  alias: null,
  location: null,
  integrationId: null,
  disabled: false,
  online: false,
  isCamera: false,
  parentDeviceId: null,
}

export function DeviceDetailScreen({
  deviceId,
  data,
  onBack,
  onOpen,
}: DeviceDetailScreenProps): React.JSX.Element {
  const t = useAdminT()
  usePushedScreen(onBack)
  const isAdmin = useKitIsAdmin()
  const [tab, setTab] = useState<DetailTab>('overview')

  const devices = known(data.devices.state)
  const device = devices?.find((d) => d.id === deviceId) ?? null
  const isCamera = device?.isCamera === true

  const record = useDeviceRecord(deviceId)
  const bindings = useDeviceBindings(deviceId)
  const links = useIdentityLinks(deviceId, isAdmin)
  const integrations = useIntegrationRows()
  const snapshot = useStateSnapshot(deviceId, true)
  const aggregate = useDeviceAggregate(deviceId)
  const power = usePowerStatus(deviceId)
  const linked = useLinkedDevices(deviceId)
  const switches = useCameraSwitches(deviceId, isCamera)
  const live = useCameraLive(deviceId, isCamera)
  const streamStats = useStreamStats(deviceId, isCamera)
  const knownRecord = known(record.state)
  const users = useOwnerUsers(knownRecord !== null && knownRecord.ownerUserId !== null)
  const bindsAdminLink =
    known(bindings.state)?.some((entry) => entry.capName === CAP_ADMIN_LINK) === true
  const adminLink = useAdminLink(deviceId, bindsAdminLink)

  const reloadAll = (): void => {
    data.reloadAll()
    record.reload()
    bindings.reload()
    snapshot.reload()
    aggregate.reload()
    power.reload()
    linked.reload()
    if (isAdmin) links.reload()
    if (isCamera) {
      switches.reload()
      live.reload()
      streamStats.reload()
    }
    if (bindsAdminLink) adminLink.reload()
  }
  const refresh = useRefreshAction(reloadAll)
  const logo = useToolbarLogo(device?.addonId)

  const subject = device ?? NO_DEVICE
  const integration = resolveDeviceIntegration(subject, known(integrations.state))
  const menu = useDeviceMenu({
    device: subject,
    features: knownRecord?.features ?? null,
    power: known(power.state),
    restartTarget: restartTargetName(subject, integration),
    onChanged: reloadAll,
    onRemoved: () => {
      data.reloadAll()
      onBack()
    },
  })

  if (devices === null) {
    return (
      <Screen title={t('devices.detail.title')} onBack={onBack} actions={[refresh]}>
        <ScreenBody>
          <ReadGate read={data.devices} label={t('devices.title')} skeletons={3}>
            {() => null}
          </ReadGate>
        </ScreenBody>
      </Screen>
    )
  }
  if (device === null) {
    return (
      <Screen title={t('devices.detail.title')} onBack={onBack}>
        <ScreenBody>
          <EmptyState
            icon={BAR_GLYPH.devices}
            title={t('devices.detail.goneTitle')}
            body={t('devices.detail.goneBody')}
            action={{ label: t('devices.detail.back'), onPress: onBack }}
          />
        </ScreenBody>
      </Screen>
    )
  }

  const ctx: RowContext = {
    t,
    all: devices,
    children: childrenByParent(devices),
    nodes: known(data.nodes.state),
    nodeNames: known(data.nodeNames.state),
    flat: false,
    onOpen,
  }
  const reads: OverviewReads = {
    record,
    bindings,
    links,
    linked,
    switches,
    streamStats,
    adminLink,
    live,
  }
  const knownSnapshot = known(snapshot.state)
  const hasConfig = showsConfigTab(aggregate.state)
  // A device whose settings answered with nothing loses the tab: the selection goes with it.
  const shownTab: DetailTab = tab === 'config' && !hasConfig ? 'overview' : tab
  const tabs: readonly TabOption<DetailTab>[] = [
    {
      id: 'overview',
      label: t('devices.tabs.overview'),
      icon: TAB_GLYPH.overview,
    },
    ...(hasConfig
      ? [
          {
            id: 'config' as const,
            label: t('devices.tabs.config'),
            icon: TAB_GLYPH.config,
          },
        ]
      : []),
    { id: 'logs', label: t('devices.tabs.logs'), icon: TAB_GLYPH.logs },
    ...(hasDeviceEvents()
      ? [
          {
            id: 'events' as const,
            label: t('devices.tabs.events'),
            icon: TAB_GLYPH.events,
          },
        ]
      : []),
    { id: 'state', label: t('devices.tabs.state'), icon: TAB_GLYPH.state },
  ]
  return (
    <Screen
      title={device.name}
      subtitle={kindLabel(device.type)}
      onBack={onBack}
      actions={[refresh, ...menu]}
      logo={logo}
    >
      <View style={styles.header}>
        <DeviceHeader
          device={device}
          displayIcon={knownRecord?.displayIcon ?? null}
          integration={integration}
          owner={ownerLabel(knownRecord?.ownerUserId ?? null, known(users.state))}
          battery={batteryBadge(knownRecord?.features ?? [], knownSnapshot)}
          network={networkLinkBadge(knownSnapshot)}
        />
        <SegmentedTabs options={tabs} value={shownTab} onChange={setTab} />
      </View>
      {shownTab === 'overview' ? (
        <OverviewTab device={device} ctx={ctx} reads={reads} onChanged={reloadAll} />
      ) : shownTab === 'config' ? (
        <DeviceConfigTab deviceId={device.id} deviceName={device.name} aggregate={aggregate} />
      ) : shownTab === 'logs' ? (
        <DeviceLogsTab deviceId={device.id} deviceType={device.type} />
      ) : shownTab === 'events' ? (
        <DeviceEventsTab deviceId={device.id} />
      ) : (
        <DeviceStateTab snapshot={snapshot} />
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.md,
    gap: SPACING.md,
  },
})
