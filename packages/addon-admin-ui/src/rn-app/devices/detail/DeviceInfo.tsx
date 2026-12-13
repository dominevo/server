/**
 * DeviceInfo — the facts of a device: its identity on the hub, what the hardware reports about itself,
 * what it can do, who provides each of its capabilities and on which node, and the identity links that
 * tie it to another device. Each part is drawn when its own read answers; a part that is not known is
 * not drawn as empty.
 */
import React from 'react'
import {
  DataListRow,
  KeyValueCard,
  Section,
  type DataListRowBadge,
  type KeyValueItem,
} from '@dominevo/viewer-kit'
import type { AdminRead } from '../../shared/admin-read.js'
import { ReadGate } from '../../shared/AdminUi.js'
import { FIELD_GLYPH } from '../../shared/glyphs.js'
import { known } from '../../shared/read-model.js'
import { useAdminT } from '../../shared/use-admin-t.js'
import type { Translate } from '../../i18n/index.js'
import { kindLabel, nodeLabel } from '../devices-model.js'
import type { DeviceRow, NodeNames } from '../devices-schemas.js'
import type { DeviceBinding, DeviceRecord, IdentityLinksAnswer } from './detail-schemas.js'
import {
  capabilityIds,
  capabilityLabel,
  hardwareRows,
  identifierRows,
  identityLinkRows,
  isWrapperBinding,
  type IdentityLinkRow,
} from './device-info-model.js'

export interface DeviceInfoProps {
  readonly device: DeviceRow
  readonly devices: readonly DeviceRow[]
  /** The names of the nodes serving the device; `null` while the bindings are unknown. */
  readonly nodes: readonly string[] | null
  readonly nodeNames: NodeNames | null
  readonly record: AdminRead<DeviceRecord>
  readonly bindings: AdminRead<readonly DeviceBinding[]>
  readonly links: AdminRead<IdentityLinksAnswer>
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
      icon: FIELD_GLYPH.kind,
    },
    {
      key: 'provider',
      label: t('devices.detail.provider'),
      value: device.addonId,
      mono: true,
      icon: FIELD_GLYPH.provider,
    },
  ]
  if (device.integrationId !== null) {
    items.push({
      key: 'integration',
      label: t('devices.detail.integration'),
      value: device.integrationId,
      mono: true,
      icon: FIELD_GLYPH.integration,
    })
  }
  // Not drawn while the bindings are unknown: a dash would read as "no node serves it".
  if (nodes !== null && nodes.length > 0) {
    items.push({
      key: 'node',
      label: t('devices.detail.node'),
      value: nodes.join(', '),
      icon: FIELD_GLYPH.node,
    })
  }
  if (device.location !== null) {
    items.push({
      key: 'location',
      label: t('devices.detail.location'),
      value: device.location,
      icon: FIELD_GLYPH.location,
    })
  }
  items.push({
    key: 'id',
    label: t('devices.detail.id'),
    value: String(device.id),
    mono: true,
    icon: FIELD_GLYPH.id,
  })
  items.push({
    key: 'stableId',
    label: t('devices.detail.stableId'),
    value: device.stableId,
    mono: true,
    icon: FIELD_GLYPH.stableId,
  })
  if (device.alias !== null) {
    items.push({
      key: 'alias',
      label: t('devices.detail.alias'),
      value: device.alias,
      mono: true,
      icon: FIELD_GLYPH.alias,
    })
  }
  return items
}

function hardwareItems(
  record: DeviceRecord,
  bindings: readonly DeviceBinding[] | null,
  t: Translate,
): readonly KeyValueItem[] {
  const items: KeyValueItem[] = hardwareRows(record.metadata).map((row) => ({
    key: `meta:${row.key}`,
    label: row.label,
    value: row.value,
  }))
  for (const row of identifierRows(record.identifiers)) {
    const kind = t(`devices.info.identifier.${row.kind}`)
    items.push({
      key: `id:${row.key}`,
      label: row.derived ? t('devices.info.derived', { kind }) : kind,
      value: row.value,
      mono: true,
    })
  }
  const capabilities = capabilityIds(record.features, bindings)
  if (capabilities.length > 0) {
    items.push({
      key: 'capabilities',
      label: t('devices.info.capabilities'),
      value: capabilities.map(capabilityLabel).join(', '),
    })
  }
  return items
}

function linkBadges(row: IdentityLinkRow, t: Translate): readonly DataListRowBadge[] | undefined {
  return row.proposed ? [{ label: t('devices.info.linkProposed'), tone: 'warning' }] : undefined
}

function IdentityLinks({
  rows,
  devices,
  onOpen,
}: {
  readonly rows: readonly IdentityLinkRow[]
  readonly devices: readonly DeviceRow[]
  readonly onOpen: (deviceId: number) => void
}): React.JSX.Element | null {
  const t = useAdminT()
  if (rows.length === 0) return null
  return (
    <Section title={t('devices.info.links')}>
      {rows.map((row) => {
        const other = devices.find((d) => d.id === row.otherDeviceId) ?? null
        return (
          <DataListRow
            key={row.id}
            title={other?.name ?? row.otherStableId}
            subtitle={`${t(`devices.info.relation.${row.relation}`)} · ${row.otherAddonId}`}
            thumbnail={{
              glyph: row.relation === 'same-device' ? 'link' : 'zap',
            }}
            badges={linkBadges(row, t)}
            onPress={other === null ? undefined : () => onOpen(other.id)}
          />
        )
      })}
    </Section>
  )
}

function Bindings({
  entries,
  nodeNames,
}: {
  readonly entries: readonly DeviceBinding[]
  readonly nodeNames: NodeNames | null
}): React.JSX.Element | null {
  const t = useAdminT()
  if (entries.length === 0) return null
  return (
    <Section
      title={t('devices.info.bindings')}
      titleValue={String(entries.length)}
      collapsible
      defaultCollapsed
    >
      {entries.map((entry, index) => (
        <DataListRow
          key={`${entry.capName}#${String(index)}`}
          title={entry.capName}
          subtitle={`${entry.providerAddonId} · ${nodeLabel(entry.providerNodeId, nodeNames)}`}
          thumbnail={{ glyph: 'puzzle' }}
          badges={
            isWrapperBinding(entry)
              ? [{ label: t('devices.info.wrapper'), muted: true }]
              : undefined
          }
        />
      ))}
    </Section>
  )
}

export function DeviceInfo({
  device,
  devices,
  nodes,
  nodeNames,
  record,
  bindings,
  links,
  onOpen,
}: DeviceInfoProps): React.JSX.Element {
  const t = useAdminT()
  const knownRecord = known(record.state)
  const knownBindings = known(bindings.state)
  const hardware = knownRecord === null ? [] : hardwareItems(knownRecord, knownBindings, t)
  const knownLinks = known(links.state)
  const linkRows = knownLinks === null ? null : identityLinkRows(knownLinks, device.id)
  return (
    <>
      <KeyValueCard title={t('devices.detail.identity')} items={identityItems(device, nodes, t)} />
      {hardware.length === 0 ? null : (
        <KeyValueCard title={t('devices.info.hardware')} items={hardware} />
      )}
      <ReadGate read={bindings} label={t('devices.info.bindings')} compact>
        {(entries) => <Bindings entries={entries} nodeNames={nodeNames} />}
      </ReadGate>
      {linkRows === null ? null : (
        <IdentityLinks rows={linkRows} devices={devices} onOpen={onOpen} />
      )}
    </>
  )
}
