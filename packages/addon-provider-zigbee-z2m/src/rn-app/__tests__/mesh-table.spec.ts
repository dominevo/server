import { describe, expect, it } from 'vitest'
import type { MeshNode } from '@dominevo/types'
import {
  deriveTableModel,
  initialTableState,
  toggleTableFilterValue,
  type TableState,
} from '@dominevo/ui-library/headless'
import { sortNodes } from '../mesh-model.js'
import {
  buildNodeTable,
  NODE_FILTER_ROLE,
  NODE_FILTER_STATE,
  NODE_FILTER_VENDOR,
  vendorOf,
  type NodeTableLabels,
} from '../mesh-table.js'

const LABELS: NodeTableLabels = {
  name: 'Name',
  status: 'Status',
  lqi: 'LQI',
  lastRead: 'Last read',
  role: 'Type',
  state: 'State',
  vendor: 'Vendor',
}

function node(over: Partial<MeshNode> & Pick<MeshNode, 'nodeKey' | 'label'>): MeshNode {
  return {
    deviceId: null,
    transport: 'zigbee',
    role: 'end-device',
    power: 'unknown',
    online: true,
    rssi: null,
    lqi: null,
    lastReadAt: null,
    ...over,
  }
}

const NODES: readonly MeshNode[] = [
  node({
    nodeKey: '0x00124b0001',
    label: 'Kitchen plug',
    role: 'router',
    online: true,
    lqi: 210,
    lastReadAt: 3000,
    vendor: 'IKEA',
    model: 'E1603',
  }),
  node({
    nodeKey: '0x00124b0002',
    label: 'Bedroom blind',
    online: false,
    lqi: 40,
    lastReadAt: 1000,
    vendor: 'IKEA',
    model: 'E1757',
  }),
  node({
    nodeKey: '0x00124b0003',
    label: 'Garage door sensor',
    online: null,
    lqi: null,
    manufacturer: 'LUMI',
    model: 'MCCGQ11LM',
  }),
  node({
    nodeKey: '0x00124b0004',
    label: 'Hall thermostat',
    role: 'sleepy-end-device',
    online: true,
    lqi: 120,
    lastReadAt: 2000,
    vendor: 'Aqara',
    model: 'WSDCGQ11LM',
  }),
  node({
    nodeKey: '0x00124b0005',
    label: 'Attic lamp',
    online: false,
    lqi: 90,
    vendor: 'Philips',
  }),
]

const definition = buildNodeTable(LABELS)

function table(over: Partial<TableState> = {}): readonly MeshNode[] {
  const state: TableState = { ...initialTableState(definition), ...over }
  return deriveTableModel(definition, NODES, state).rows
}

const names = (rows: readonly MeshNode[]): string[] => rows.map((n) => n.label)

describe('the node table definition', () => {
  it('opens in the order the list always had: offline, then unknown, then online, by name', () => {
    expect(names(table())).toEqual(names(sortNodes(NODES)))
    expect(names(table())).toEqual([
      'Attic lamp',
      'Bedroom blind',
      'Garage door sensor',
      'Hall thermostat',
      'Kitchen plug',
    ])
  })

  it('searches the friendly name, the model, the vendor, the manufacturer and the ieee address', () => {
    expect(names(table({ search: 'kitchen' }))).toEqual(['Kitchen plug'])
    expect(names(table({ search: 'wsdcgq' }))).toEqual(['Hall thermostat'])
    expect(names(table({ search: 'ikea' }))).toEqual(['Bedroom blind', 'Kitchen plug'])
    // the vendor of a node that only reports itself through its manufacturer string
    expect(names(table({ search: 'lumi' }))).toEqual(['Garage door sensor'])
    expect(names(table({ search: '0x00124b0004' }))).toEqual(['Hall thermostat'])
    expect(table({ search: 'no such node' })).toEqual([])
  })

  it('filters by type, state and vendor; values inside one filter are OR, filters are AND', () => {
    const base = initialTableState(definition)
    const router = toggleTableFilterValue(base, NODE_FILTER_ROLE, 'router')
    expect(names(table(router))).toEqual(['Kitchen plug'])

    const offline = toggleTableFilterValue(base, NODE_FILTER_STATE, 'offline')
    expect(names(table(offline))).toEqual(['Attic lamp', 'Bedroom blind'])

    const either = toggleTableFilterValue(offline, NODE_FILTER_STATE, 'unknown')
    expect(names(table(either))).toEqual(['Attic lamp', 'Bedroom blind', 'Garage door sensor'])

    const ikeaOffline = toggleTableFilterValue(offline, NODE_FILTER_VENDOR, 'IKEA')
    expect(names(table(ikeaOffline))).toEqual(['Bedroom blind'])
  })

  it('offers the three states even when no node is in one, and the vendors the nodes carry', () => {
    const model = deriveTableModel(
      definition,
      NODES.filter((n) => n.online === true),
      initialTableState(definition),
    )
    const state = model.filters.find((f) => f.id === NODE_FILTER_STATE)
    expect(state?.options.map((o) => [o.value, o.count])).toEqual([
      ['online', 2],
      ['offline', 0],
      ['unknown', 0],
    ])
    const all = deriveTableModel(definition, NODES, initialTableState(definition))
    const vendors = all.filters.find((f) => f.id === NODE_FILTER_VENDOR)
    expect(vendors?.options.map((o) => o.value).sort()).toEqual([
      'Aqara',
      'IKEA',
      'LUMI',
      'Philips',
    ])
  })

  it('sorts by link quality with an unknown LQI last in both directions', () => {
    expect(names(table({ sort: { columnKey: 'lqi', dir: 'asc' } }))).toEqual([
      'Bedroom blind',
      'Attic lamp',
      'Hall thermostat',
      'Kitchen plug',
      'Garage door sensor',
    ])
    expect(names(table({ sort: { columnKey: 'lqi', dir: 'desc' } }))).toEqual([
      'Kitchen plug',
      'Hall thermostat',
      'Attic lamp',
      'Bedroom blind',
      'Garage door sensor',
    ])
  })

  it('sorts by name and by the time of the last read, a node never read last', () => {
    expect(names(table({ sort: { columnKey: 'name', dir: 'desc' } }))[0]).toBe('Kitchen plug')
    expect(names(table({ sort: { columnKey: 'lastRead', dir: 'desc' } }))).toEqual([
      'Kitchen plug',
      'Hall thermostat',
      'Bedroom blind',
      // the two never-read nodes tie: they fall back to name order, not arrival order
      'Attic lamp',
      'Garage door sensor',
    ])
  })

  it('reads a vendor from the server table first, then from what the node reports', () => {
    expect(vendorOf(NODES[0] as MeshNode)).toBe('IKEA')
    expect(vendorOf(NODES[2] as MeshNode)).toBe('LUMI')
    expect(vendorOf(node({ nodeKey: 'x', label: 'x', vendor: '  ' }))).toBeNull()
  })
})
