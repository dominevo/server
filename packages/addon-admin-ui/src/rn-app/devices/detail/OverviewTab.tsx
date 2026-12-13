/**
 * OverviewTab — the device at a glance, in the web page's order: the hero (the device's own controls,
 * or a camera's live figures where the web page has the player), resync, the notification mute, a
 * camera's quick stats and stream network figures, the device's facts, the devices around it (parent,
 * children, linked), a camera's function switches and the link to its web interface.
 */
import React from 'react'
import { DataListRow, DeviceControls, Section } from '@dominevo/viewer-kit'
import type { AdminRead } from '../../shared/admin-read.js'
import { ReadGate, ScreenBody } from '../../shared/AdminUi.js'
import { known } from '../../shared/read-model.js'
import { useAdminT } from '../../shared/use-admin-t.js'
import { CameraSwitches } from '../CameraSwitches.js'
import { DeviceRowView, type RowContext } from '../DeviceList.js'
import { deviceNodeLabels } from '../devices-model.js'
import type { CameraSwitch, DeviceRow, LinkedDevice } from '../devices-schemas.js'
import { CameraHero, CameraQuickStats, type CameraLive } from './CameraStats.js'
import type {
  AdminLink,
  DeviceBinding,
  DeviceRecord,
  IdentityLinksAnswer,
  StreamStats,
} from './detail-schemas.js'
import { FEATURE_RESYNCABLE } from './device-header-model.js'
import { DeviceInfo } from './DeviceInfo.js'
import { NotificationMute } from './NotificationMute.js'
import { ResyncCard, WebInterfaceCard } from './OverviewCards.js'
import { StreamNetworkStats } from './StreamNetworkStats.js'

export interface OverviewReads {
  readonly record: AdminRead<DeviceRecord>
  readonly bindings: AdminRead<readonly DeviceBinding[]>
  readonly links: AdminRead<IdentityLinksAnswer>
  readonly linked: AdminRead<readonly LinkedDevice[]>
  readonly switches: AdminRead<readonly CameraSwitch[]>
  readonly streamStats: AdminRead<readonly StreamStats[]>
  readonly adminLink: AdminRead<AdminLink>
  readonly live: CameraLive
}

export interface OverviewTabProps {
  readonly device: DeviceRow
  readonly ctx: RowContext
  readonly reads: OverviewReads
  /** Called after a write was answered: it may have moved what the device list shows. */
  readonly onChanged: () => void
}

/** The device's own state and controls; nothing on a host whose kit has no such component. */
function ControlsHero({ deviceId }: { readonly deviceId: number }): React.JSX.Element | null {
  return typeof DeviceControls === 'function' ? <DeviceControls deviceId={deviceId} /> : null
}

export function OverviewTab({
  device,
  ctx,
  reads,
  onChanged,
}: OverviewTabProps): React.JSX.Element {
  const t = useAdminT()
  const { all: devices, children, nodes, nodeNames, onOpen } = ctx
  const parent = devices.find((d) => d.id === device.parentDeviceId) ?? null
  const own = children.get(device.id) ?? []
  const features = known(reads.record.state)?.features ?? []
  return (
    <ScreenBody>
      {device.isCamera ? <CameraHero live={reads.live} /> : <ControlsHero deviceId={device.id} />}
      {features.includes(FEATURE_RESYNCABLE) ? (
        <ResyncCard deviceId={device.id} deviceName={device.name} onChanged={onChanged} />
      ) : null}
      <NotificationMute deviceId={device.id} deviceName={device.name} isCamera={device.isCamera} />
      {device.isCamera ? <CameraQuickStats live={reads.live} /> : null}
      {device.isCamera ? <StreamNetworkStats stats={reads.streamStats} /> : null}
      <DeviceInfo
        device={device}
        devices={devices}
        nodes={deviceNodeLabels(device.id, nodes, nodeNames)}
        nodeNames={nodeNames}
        record={reads.record}
        bindings={reads.bindings}
        links={reads.links}
        onOpen={onOpen}
      />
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
      <ReadGate read={reads.linked} label={t('devices.detail.linked')} compact>
        {(rows) =>
          rows.length === 0 ? null : (
            <Section title={t('devices.detail.linked')}>
              {rows.map((row) => (
                <DataListRow
                  key={row.deviceId}
                  title={row.name}
                  subtitle={row.location ?? undefined}
                  thumbnail={{ glyph: 'link' }}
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
      {device.isCamera ? (
        <CameraSwitches
          deviceId={device.id}
          deviceName={device.name}
          switches={reads.switches}
          onChanged={onChanged}
        />
      ) : null}
      <WebInterfaceCard link={reads.adminLink} deviceOnline={device.online} />
    </ScreenBody>
  )
}
