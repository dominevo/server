import { describe, expect, it } from 'vitest'
import {
  deriveTableModel,
  initialTableState,
  toggleTableFilterValue,
  type TableState,
} from '@dominevo/ui-library/headless'
import { CcuDeviceRowSchema, type CcuDeviceRow } from '../../ccu/ccu-schemas.js'
import { filterDevices } from '../ccu-model.js'
import {
  buildDeviceTable,
  DEVICE_FILTER_HEALTH,
  DEVICE_FILTER_RADIO,
  DEVICE_FILTER_ROOM,
  DEVICE_FILTER_TYPE,
  glyphOf,
  radioOf,
  type DeviceTableLabels,
} from '../ccu-table.js'

const LABELS: DeviceTableLabels = {
  name: 'Name',
  room: 'Room',
  type: 'Type',
  signal: 'Signal',
  health: 'Health',
  radio: 'Radio',
}

function device(over: Partial<CcuDeviceRow> & { readonly address: string }): CcuDeviceRow {
  return CcuDeviceRowSchema.parse({
    type: 'HmIP-BROLL',
    name: null,
    rooms: [],
    functions: [],
    firmware: null,
    availableFirmware: null,
    updatable: null,
    rssi: null,
    rssiPeer: null,
    dutyCycle: null,
    dutyCycleLimited: null,
    lowBattery: null,
    unreach: null,
    configPending: null,
    sabotage: null,
    ...over,
  })
}

const ROWS: readonly CcuDeviceRow[] = [
  device({
    address: 'A001',
    name: 'Living blind',
    type: 'HmIP-BROLL',
    rooms: ['Living room'],
    rssi: -60,
  }),
  device({
    address: 'A002',
    name: 'Kitchen thermostat',
    type: 'HmIP-eTRV-2',
    rooms: ['Kitchen'],
    rssi: -85,
    lowBattery: true,
    functions: ['Heating'],
  }),
  device({
    address: 'B003',
    name: 'Hall switch',
    type: 'HM-LC-Sw1-FM',
    rooms: ['Hall'],
    unreach: true,
  }),
  device({ address: 'C004', name: null, type: 'HMW-IO-12-Sw7-DR', rooms: [], sabotage: true }),
  device({
    address: 'A005',
    name: 'Bedroom window',
    type: 'HmIP-SWDO',
    rooms: ['Bedroom', 'Living room'],
    rssi: -70,
  }),
]

const definition = buildDeviceTable(LABELS)

function table(over: Partial<TableState> = {}): readonly CcuDeviceRow[] {
  const state: TableState = { ...initialTableState(definition), ...over }
  return deriveTableModel(definition, ROWS, state).rows
}
const addrs = (rows: readonly CcuDeviceRow[]): string[] => rows.map((r) => r.address)
const asSet = (rows: readonly CcuDeviceRow[]): Set<string> => new Set(addrs(rows))

describe('the CCU device table definition', () => {
  it('opens in the order the list always had (filterDevices: by name, address when unnamed)', () => {
    expect(addrs(table())).toEqual(addrs(filterDevices(ROWS, { search: '', issue: null })))
  })

  it('searches name, address, type, room and function', () => {
    expect(addrs(table({ search: 'kitchen' }))).toEqual(['A002'])
    expect(addrs(table({ search: 'c004' }))).toEqual(['C004'])
    expect(addrs(table({ search: 'swdo' }))).toEqual(['A005'])
    expect(addrs(table({ search: 'bedroom' }))).toEqual(['A005'])
    expect(addrs(table({ search: 'heating' }))).toEqual(['A002'])
    expect(table({ search: 'nothing here' })).toEqual([])
  })

  it('filters by health exactly like the old chips did', () => {
    const base = initialTableState(definition)
    for (const issue of ['unreach', 'sabotage', 'lowBattery', 'ok'] as const) {
      const got = addrs(table(toggleTableFilterValue(base, DEVICE_FILTER_HEALTH, issue)))
      expect(got).toEqual(addrs(filterDevices(ROWS, { search: '', issue })))
      expect(got.length).toBeGreaterThan(0)
    }
  })

  it('filters by room (a device in two rooms matches both), type and radio; filters AND', () => {
    const base = initialTableState(definition)
    const living = toggleTableFilterValue(base, DEVICE_FILTER_ROOM, 'Living room')
    expect(asSet(table(living))).toEqual(new Set(['A001', 'A005']))
    const bedroom = toggleTableFilterValue(base, DEVICE_FILTER_ROOM, 'Bedroom')
    expect(addrs(table(bedroom))).toEqual(['A005'])
    const byType = toggleTableFilterValue(base, DEVICE_FILTER_TYPE, 'HM-LC-Sw1-FM')
    expect(addrs(table(byType))).toEqual(['B003'])
    const hmip = toggleTableFilterValue(base, DEVICE_FILTER_RADIO, 'hmip')
    expect(asSet(table(hmip))).toEqual(new Set(['A001', 'A002', 'A005']))
    const wired = toggleTableFilterValue(base, DEVICE_FILTER_RADIO, 'wired')
    expect(addrs(table(wired))).toEqual(['C004'])
    const hmipLiving = toggleTableFilterValue(hmip, DEVICE_FILTER_ROOM, 'Living room')
    expect(asSet(table(hmipLiving))).toEqual(new Set(['A001', 'A005']))
  })

  it('sorts by signal with devices that report none last in both directions', () => {
    const asc = addrs(table({ sort: { columnKey: 'signal', dir: 'asc' } }))
    expect(asc.slice(0, 3)).toEqual(['A002', 'A005', 'A001'])
    expect(new Set(asc.slice(3))).toEqual(new Set(['B003', 'C004']))
    const desc = addrs(table({ sort: { columnKey: 'signal', dir: 'desc' } }))
    expect(desc.slice(0, 3)).toEqual(['A001', 'A005', 'A002'])
    expect(new Set(desc.slice(3))).toEqual(new Set(['B003', 'C004']))
  })

  it('sorts by room (roomless last), by type and by health (worst first)', () => {
    const room = addrs(table({ sort: { columnKey: 'room', dir: 'asc' } }))
    expect(room[0]).toBe('A005') // Bedroom
    expect(room.at(-1)).toBe('C004')
    expect(addrs(table({ sort: { columnKey: 'type', dir: 'asc' } }))[0]).toBe('B003')
    const health = addrs(table({ sort: { columnKey: 'health', dir: 'asc' } }))
    expect(health[0]).toBe('B003') // unreachable first
    expect(health.at(-1)).toBe('A001') // ok last
  })

  it('knows the radio from the type name and picks a glyph per category', () => {
    expect(ROWS.map(radioOf)).toEqual(['hmip', 'hmip', 'bidcos', 'wired', 'hmip'])
    expect(radioOf(device({ address: 'Z', type: 'CUX-9000' }))).toBe('other')
    expect(glyphOf('HmIP-eTRV-2')).toBe('thermometer')
    expect(glyphOf('HmIP-BROLL')).toBe('blinds')
    expect(glyphOf('XYZ')).toBe('cpu')
  })
})
