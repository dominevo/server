/**
 * ccu-table — the device list as a headless table definition: what the search reads, which chips
 * filter (health, room, device type, radio), which columns sort. Pure (no React, no host module):
 * the tab hands it to `useDataTable` and the viewer's `DataList` draws the result.
 *
 * What the previous list did stays: the search is over name, address, type, rooms and functions,
 * the health chips are the `deviceIssue` states, and the order nobody touched is by name.
 */
import type { TableDefinition, TableSortState } from '@dominevo/ui-library/headless'
import type { CcuDeviceRow } from '../ccu/ccu-schemas.js'
import { deviceIssue } from '../ui/ccu-health.js'
import { ISSUE_ORDER } from './ccu-model.js'

export type RadioInterface = 'hmip' | 'bidcos' | 'wired' | 'other'

export const DEVICE_FILTER_HEALTH = 'health'
export const DEVICE_FILTER_ROOM = 'room'
export const DEVICE_FILTER_TYPE = 'type'
export const DEVICE_FILTER_RADIO = 'radio'

/** Labels the definition needs from the app's translator; the caller resolves the keys. */
export interface DeviceTableLabels {
  readonly name: string
  readonly room: string
  readonly type: string
  readonly signal: string
  readonly health: string
  readonly radio: string
}

/** The radio a device sits on, from its type name: `HmIP-*`, `HMW-*` (wired), `HM-*` (BidCos). */
export function radioOf(row: CcuDeviceRow): RadioInterface {
  const type = row.type.toUpperCase()
  if (type.startsWith('HMIP')) return 'hmip'
  if (type.startsWith('HMW')) return 'wired'
  if (type.startsWith('HM-')) return 'bidcos'
  return 'other'
}

export function displayName(row: CcuDeviceRow): string {
  return row.name ?? row.address
}

function healthRank(row: CcuDeviceRow): number {
  return ISSUE_ORDER.indexOf(deviceIssue(row))
}

export const DEVICE_DEFAULT_SORT: TableSortState = {
  columnKey: 'name',
  dir: 'asc',
}

/** The glyph (an icon-catalog key) a device type draws until its picture is on disk. */
export function glyphOf(type: string): string {
  const t = type.toUpperCase()
  if (/THERM|WTH|ETRV|HEATING|CLIMATE|TC-IT|RT-DN/.test(t)) return 'thermometer'
  if (/SMOKE|SWSD|WSD/.test(t)) return 'flame'
  if (/BLIND|BROLL|FROLL|JAL|ROLL|SHUTTER/.test(t)) return 'blinds'
  if (/DIM|BDT|LED|LIGHT/.test(t)) return 'lightbulb'
  if (/SWDO|SCI|SC-|SEC-SC|CONTACT|WIN|TFK/.test(t)) return 'door-open'
  if (/SMI|SPI|MOTION|PRESENCE|MDIR/.test(t)) return 'activity'
  if (/RC|WRC|KEY|BRC|PB-|REMOTE|SWITCH-2|DBB|STE/.test(t)) return 'circle-dot'
  if (/PS|SW|ACT|LC-SW|PLUG|MEASURING/.test(t)) return 'plug'
  return 'cpu'
}

export function buildDeviceTable(labels: DeviceTableLabels): TableDefinition<CcuDeviceRow> {
  return {
    columns: [
      {
        id: 'name',
        label: labels.name,
        mobile: 'primary',
        sortable: true,
        text: (row) => displayName(row),
        value: (row) => displayName(row).toLowerCase(),
      },
      {
        id: 'health',
        label: labels.health,
        mobile: 'keep',
        sortable: true,
        value: (row) => healthRank(row),
        compare: (a, b) =>
          healthRank(a) - healthRank(b) || displayName(a).localeCompare(displayName(b)),
      },
      {
        id: 'room',
        label: labels.room,
        mobile: 'detail',
        sortable: true,
        value: (row) => (row.rooms[0] === undefined ? null : row.rooms[0].toLowerCase()),
      },
      {
        id: 'type',
        label: labels.type,
        mobile: 'detail',
        sortable: true,
        value: (row) => row.type.toLowerCase(),
      },
      // dBm is negative: the stronger signal is the HIGHER number, so ascending = weakest first.
      {
        id: 'signal',
        label: labels.signal,
        mobile: 'keep',
        sortable: true,
        value: (row) => row.rssi,
      },
    ],
    rowKey: (row) => row.address,
    searchFields: [
      { id: 'name', text: (row) => row.name ?? '' },
      { id: 'address', text: (row) => row.address },
      { id: 'type', text: (row) => row.type },
      { id: 'rooms', text: (row) => row.rooms.join(' ') },
      { id: 'functions', text: (row) => row.functions.join(' ') },
    ],
    filters: [
      {
        kind: 'enum',
        id: DEVICE_FILTER_HEALTH,
        label: labels.health,
        // options derived from the rows: a health state nobody is in draws no chip, as before
        values: (row) => [deviceIssue(row)],
      },
      {
        kind: 'enum',
        id: DEVICE_FILTER_ROOM,
        label: labels.room,
        values: (row) => row.rooms,
      },
      {
        kind: 'enum',
        id: DEVICE_FILTER_TYPE,
        label: labels.type,
        values: (row) => [row.type],
      },
      {
        kind: 'enum',
        id: DEVICE_FILTER_RADIO,
        label: labels.radio,
        values: (row) => [radioOf(row)],
      },
    ],
    defaultSort: DEVICE_DEFAULT_SORT,
  }
}
