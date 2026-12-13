/**
 * DeviceHeader — the line that stays above the tabs: what serves the device (its integration), what
 * kind of device it is and where, its status, and the badges a glance needs — the owner of a personal
 * device, the battery, the network link. Each badge is drawn only once its fact is known.
 */
import React from 'react'
import { DataListRow, type DataListRowBadge } from '@dominevo/viewer-kit'
import { BAR_GLYPH, WIDE_GLYPH } from '../../shared/glyphs.js'
import { useAdminT } from '../../shared/use-admin-t.js'
import type { Translate } from '../../i18n/index.js'
import { DeviceStatusPill } from '../DeviceList.js'
import { deviceStatus } from '../devices-model.js'
import type { DeviceRow } from '../devices-schemas.js'
import {
  deviceGlyph,
  integrationName,
  type BatteryBadge,
  type DeviceIntegration,
  type NetworkLinkBadge,
} from './device-header-model.js'

/** Below this level a battery badge is a warning. */
const LOW_BATTERY_PERCENT = 20

export interface DeviceHeaderProps {
  readonly device: DeviceRow
  readonly displayIcon: string | null
  readonly integration: DeviceIntegration
  readonly owner: string | null
  readonly battery: BatteryBadge | null
  readonly network: NetworkLinkBadge | null
}

function batteryText(battery: BatteryBadge, t: Translate): string {
  const level =
    battery.level === null
      ? t('devices.header.battery')
      : t('devices.header.batteryLevel', { level: battery.level })
  return battery.charging === 'dc' || battery.charging === 'solar'
    ? t('devices.header.batteryCharging', { battery: level })
    : level
}

/** The battery badge's glyph: charging wins over low, low over plain. */
function batteryGlyph(battery: BatteryBadge, low: boolean): string {
  if (battery.charging === 'dc' || battery.charging === 'solar') return WIDE_GLYPH.batteryCharging
  return low ? WIDE_GLYPH.batteryLow : WIDE_GLYPH.battery
}

function networkText(network: NetworkLinkBadge, t: Translate): string {
  const name = network.ssid ?? t(`devices.header.network.${network.type}`)
  return network.signal === null
    ? name
    : t('devices.header.networkSignal', {
        network: name,
        signal: network.signal,
      })
}

function headerBadges(
  { owner, battery, network }: Pick<DeviceHeaderProps, 'owner' | 'battery' | 'network'>,
  t: Translate,
): readonly DataListRowBadge[] | undefined {
  const badges: DataListRowBadge[] = []
  if (owner !== null)
    badges.push({
      label: t('devices.header.owner', { owner }),
      tone: 'info',
      icon: WIDE_GLYPH.person,
    })
  if (battery !== null) {
    const low = battery.level !== null && battery.level < LOW_BATTERY_PERCENT
    badges.push({
      label: batteryText(battery, t),
      tone: low ? 'warning' : 'neutral',
      icon: batteryGlyph(battery, low),
    })
  }
  if (network !== null) badges.push({ label: networkText(network, t), icon: BAR_GLYPH.network })
  return badges.length === 0 ? undefined : badges
}

export function DeviceHeader(props: DeviceHeaderProps): React.JSX.Element {
  const t = useAdminT()
  const { device, displayIcon, integration } = props
  const label = t('devices.detail.integration')
  return (
    <DataListRow
      title={integrationName(device, integration)}
      subtitle={device.location === null ? label : `${label} · ${device.location}`}
      thumbnail={{ glyph: deviceGlyph(device.type, displayIcon) }}
      badges={headerBadges(props, t)}
      trailing={<DeviceStatusPill status={deviceStatus(device)} size="sm" />}
    />
  )
}
