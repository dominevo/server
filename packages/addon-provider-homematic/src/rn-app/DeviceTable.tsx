/**
 * CcuDeviceTable — the CCU's devices as the viewer's `DataList`: search, filter chips (health, room,
 * device type, radio), a sort sheet, and a thumbnail (the device type's picture the addon caches from
 * the CCU, a glyph until it is on disk). The health of a device is the status dot; the signal is the
 * reading. An app build without `DataList` keeps the plain list (`HAS_DATA_LIST`).
 */
import React, { useMemo } from 'react'
import { DataList, DataListRow, type DataListStatusTone } from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import type { CcuDeviceRow } from '../ccu/ccu-schemas.js'
import { deviceIssue, type DeviceIssue } from '../ui/ccu-health.js'
import {
  buildDeviceTable,
  DEVICE_FILTER_HEALTH,
  DEVICE_FILTER_RADIO,
  displayName,
  glyphOf,
  type DeviceTableLabels,
} from './ccu-table.js'
import { Pill } from './CcuUi.js'
import { useThumbnail } from './use-thumbnail.js'
import { useCcuT } from './use-ccu-t.js'

/** False on an app build older than the `DataList` kit export: the tab keeps the plain list. */
export const HAS_DATA_LIST = typeof DataList === 'function' && typeof DataListRow === 'function'

export const ISSUE_LABEL = {
  unreach: 'devices.unreach',
  sabotage: 'devices.sabotage',
  lowBattery: 'devices.lowBattery',
  configPending: 'devices.configPending',
  ok: 'devices.ok',
} as const

const ISSUE_TONE: Readonly<Record<DeviceIssue, DataListStatusTone>> = {
  unreach: 'danger',
  sabotage: 'danger',
  lowBattery: 'warning',
  configPending: 'info',
  ok: 'success',
}

export interface DeviceTableProps {
  readonly rows: readonly CcuDeviceRow[]
  readonly onOpen: (address: string) => void
}

export function CcuDeviceTable({ rows, onOpen }: DeviceTableProps): React.JSX.Element {
  const t = useCcuT()
  const thumbnailFor = useThumbnail()
  const labels = useMemo<DeviceTableLabels>(
    () => ({
      name: t('app.table.name'),
      room: t('app.table.room'),
      type: t('app.table.type'),
      signal: t('app.table.signal'),
      health: t('app.table.health'),
      radio: t('app.table.radio'),
    }),
    [t],
  )
  const definition = useMemo(() => buildDeviceTable(labels), [labels])
  const table = useDataTable(definition, rows)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )

  const optionLabel = (filterId: string, value: string): string | undefined => {
    if (filterId === DEVICE_FILTER_HEALTH) return t(`devices.${value}`)
    if (filterId === DEVICE_FILTER_RADIO) return t(`app.radio.${value}`)
    return undefined
  }

  return (
    <DataList
      table={table}
      sortColumns={sortColumns}
      keyExtractor={(row: CcuDeviceRow) => row.address}
      searchPlaceholder={t('app.table.search')}
      optionLabel={optionLabel}
      emptyText={t('devices.none')}
      renderRow={(row: CcuDeviceRow) => {
        const issue = deviceIssue(row)
        return (
          <DataListRow
            title={displayName(row)}
            subtitle={[row.type, row.rooms.join(', ')].filter((s) => s !== '').join(' · ')}
            thumbnail={thumbnailFor(row.imageRef, glyphOf(row.type))}
            values={row.rssi === null ? [] : [t('app.table.dbm', { dbm: row.rssi })]}
            trailing={
              row.inbox === true ? <Pill label={t('pairing.inboxBadge')} tone="info" /> : undefined
            }
            status={ISSUE_TONE[issue]}
            statusLabel={t(ISSUE_LABEL[issue])}
            onPress={() => onOpen(row.address)}
          />
        )
      }}
    />
  )
}
