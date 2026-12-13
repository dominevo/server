/**
 * DeviceDetailScreen — one device: its status, who provides it and where, the devices around it
 * (parent, children, linked) and the actions an operator takes from a phone. A camera also shows its
 * function switches. A pushed screen: the section selector is hidden and Back returns to where the
 * operator came from (the list, or the device they opened this one from).
 */
import React from 'react'
import {
  DataListRow,
  EmptyState,
  KeyValueCard,
  Section,
  type KeyValueItem,
} from '@dominevo/viewer-kit'
import {
  ReadGate,
  Screen,
  ScreenBody,
  usePushedScreen,
  useRefreshAction,
} from '../shared/AdminUi.js'
import { known } from '../shared/read-model.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { Translate } from '../i18n/index.js'
import { CameraSwitches } from './CameraSwitches.js'
import { DeviceActions } from './DeviceActions.js'
import { DeviceRowView, DeviceStatusPill, type RowContext } from './DeviceList.js'
import { useCameraSwitches, useLinkedDevices, type DevicesData } from './devices-api.js'
import { childrenByParent, deviceNodeLabels, deviceStatus, kindLabel } from './devices-model.js'
import type { DeviceRow } from './devices-schemas.js'

export interface DeviceDetailScreenProps {
  readonly deviceId: number
  readonly data: DevicesData
  readonly onBack: () => void
  readonly onOpen: (deviceId: number) => void
}

function identityItems(
  device: DeviceRow,
  nodes: readonly string[] | null,
  t: Translate,
): readonly KeyValueItem[] {
  const items: KeyValueItem[] = [
    {
      key: 'kind',
      label: t('devices.detail.kind'),
      value: kindLabel(device.type),
    },
    {
      key: 'provider',
      label: t('devices.detail.provider'),
      value: device.addonId,
      mono: true,
    },
  ]
  if (device.integrationId !== null) {
    items.push({
      key: 'integration',
      label: t('devices.detail.integration'),
      value: device.integrationId,
      mono: true,
    })
  }
  // Not drawn while the bindings are unknown: a dash would read as "no node serves it".
  if (nodes !== null && nodes.length > 0) {
    items.push({
      key: 'node',
      label: t('devices.detail.node'),
      value: nodes.join(', '),
    })
  }
  if (device.location !== null) {
    items.push({
      key: 'location',
      label: t('devices.detail.location'),
      value: device.location,
    })
  }
  items.push({
    key: 'id',
    label: t('devices.detail.id'),
    value: String(device.id),
    mono: true,
  })
  items.push({
    key: 'stableId',
    label: t('devices.detail.stableId'),
    value: device.stableId,
    mono: true,
  })
  if (device.alias !== null) {
    items.push({
      key: 'alias',
      label: t('devices.detail.alias'),
      value: device.alias,
      mono: true,
    })
  }
  return items
}

export function DeviceDetailScreen({
  deviceId,
  data,
  onBack,
  onOpen,
}: DeviceDetailScreenProps): React.JSX.Element {
  const t = useAdminT()
  usePushedScreen(onBack)

  const devices = known(data.devices.state)
  const device = devices?.find((d) => d.id === deviceId) ?? null
  const linked = useLinkedDevices(deviceId)
  const switches = useCameraSwitches(deviceId, device?.isCamera === true)
  const refresh = useRefreshAction(() => {
    data.reloadAll()
    linked.reload()
    if (device?.isCamera === true) switches.reload()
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
            title={t('devices.detail.goneTitle')}
            body={t('devices.detail.goneBody')}
            action={{ label: t('devices.detail.back'), onPress: onBack }}
          />
        </ScreenBody>
      </Screen>
    )
  }

  const nodes = known(data.nodes.state)
  const nodeNames = known(data.nodeNames.state)
  const children = childrenByParent(devices)
  const ctx: RowContext = {
    t,
    all: devices,
    children,
    nodes,
    nodeNames,
    flat: false,
    onOpen,
  }
  const parent = devices.find((d) => d.id === device.parentDeviceId) ?? null
  const own = children.get(device.id) ?? []
  return (
    <Screen
      title={device.name}
      subtitle={kindLabel(device.type)}
      onBack={onBack}
      actions={[refresh]}
    >
      <ScreenBody>
        <DeviceStatusPill status={deviceStatus(device)} />
        <KeyValueCard
          title={t('devices.detail.identity')}
          items={identityItems(device, deviceNodeLabels(device.id, nodes, nodeNames), t)}
        />
        {device.isCamera ? (
          <CameraSwitches
            deviceId={device.id}
            deviceName={device.name}
            switches={switches}
            onChanged={data.reloadAll}
          />
        ) : null}
        {parent === null ? null : (
          <Section title={t('devices.detail.parent')}>
            <DeviceRowView device={parent} ctx={ctx} />
          </Section>
        )}
        {own.length === 0 ? null : (
          <Section title={t('devices.detail.children')}>
            {own.map((child) => (
              <DeviceRowView key={child.id} device={child} ctx={ctx} />
            ))}
          </Section>
        )}
        <ReadGate read={linked} label={t('devices.detail.linked')} compact>
          {(rows) =>
            rows.length === 0 ? null : (
              <Section title={t('devices.detail.linked')}>
                {rows.map((row) => (
                  <DataListRow
                    key={row.deviceId}
                    title={row.name}
                    subtitle={row.location ?? undefined}
                    onPress={
                      devices.some((d) => d.id === row.deviceId)
                        ? () => onOpen(row.deviceId)
                        : undefined
                    }
                  />
                ))}
              </Section>
            )
          }
        </ReadGate>
        <DeviceActions
          device={device}
          onChanged={data.reloadAll}
          onRemoved={() => {
            data.reloadAll()
            onBack()
          }}
        />
      </ScreenBody>
    </Screen>
  )
}
