import { describe, expect, it } from 'vitest'
import {
  NO_FILTERS,
  childrenByParent,
  deviceNodeLabels,
  deviceStatus,
  filterDevices,
  filtersActive,
  kindLabel,
  kindOptions,
  nodeOptions,
  statusesPresent,
  topLevelDevices,
  type DeviceFilters,
} from '../devices/devices-model.js'
import {
  parseDeviceNodes,
  parseDevices,
  parseNodeNames,
  type DeviceRow,
} from '../devices/devices-schemas.js'
import { RAW_BINDINGS, RAW_DEVICES, RAW_NODE_DIRECTORY, RAW_SENSOR } from './devices-fixtures.js'

const DEVICES: readonly DeviceRow[] = parseDevices(RAW_DEVICES) ?? []
const NODES = parseDeviceNodes(RAW_BINDINGS)
const NAMES = parseNodeNames(RAW_NODE_DIRECTORY)
const contains = (text: string, query: string): boolean =>
  text.toLowerCase().includes(query.toLowerCase())
const names = (rows: readonly DeviceRow[]): readonly string[] => rows.map((d) => d.name)
const filtered = (filters: Partial<DeviceFilters>, nodes = NODES): readonly string[] =>
  names(filterDevices(DEVICES, { ...NO_FILTERS, ...filters }, nodes, contains))

describe('deviceStatus', () => {
  it('a disabled device is disabled whether or not it is reachable: off is not broken', () => {
    expect(deviceStatus({ disabled: true, online: false })).toBe('disabled')
    expect(deviceStatus({ disabled: true, online: true })).toBe('disabled')
    expect(deviceStatus({ disabled: false, online: false })).toBe('offline')
    expect(deviceStatus({ disabled: false, online: true })).toBe('online')
  })
})

describe('the hierarchy', () => {
  it('comes from the parent id alone', () => {
    expect(names(topLevelDevices(DEVICES))).toEqual(['Boiler room', 'Front door'])
    expect(names(childrenByParent(DEVICES).get(200) ?? [])).toEqual([
      'Annex pump',
      'Boiler temperature',
    ])
    expect(childrenByParent(DEVICES).has(101)).toBe(false)
  })
  it('a child whose parent the hub did not list is not lost', () => {
    const orphan = parseDevices([RAW_SENSOR]) ?? []
    expect(names(topLevelDevices(orphan))).toEqual(['Boiler temperature'])
  })
})

describe('filterDevices', () => {
  it('nothing asked leaves everything, by name', () => {
    expect(filtersActive(NO_FILTERS)).toBe(false)
    expect(filtered({})).toEqual(['Annex pump', 'Boiler room', 'Boiler temperature', 'Front door'])
  })
  it('a search reads the name, the alias, the location, the provider and the id', () => {
    expect(filtered({ query: 'boiler' })).toEqual(['Boiler room', 'Boiler temperature'])
    expect(filtered({ query: 'front_door' })).toEqual(['Front door'])
    expect(filtered({ query: 'porch' })).toEqual(['Front door'])
    expect(filtered({ query: 'provider-rtsp' })).toEqual(['Front door'])
    expect(filtered({ query: '202' })).toEqual(['Annex pump'])
    expect(filtersActive({ ...NO_FILTERS, query: '  ' })).toBe(false)
  })
  it('kind, status and node narrow together', () => {
    expect(filtered({ kinds: ['sensor', 'camera'] })).toEqual(['Boiler temperature', 'Front door'])
    expect(filtered({ statuses: ['disabled'] })).toEqual(['Annex pump'])
    expect(filtered({ statuses: ['offline'] })).toEqual(['Boiler temperature'])
    expect(filtered({ nodeIds: ['agent-1'] })).toEqual(['Front door'])
    expect(filtered({ nodeIds: ['hub'], kinds: ['sensor'] })).toEqual(['Boiler temperature'])
  })
  it('a node filter hides nothing while the bindings are not known', () => {
    expect(filtered({ nodeIds: ['agent-1'] }, null)).toHaveLength(4)
  })
})

describe('the filter options', () => {
  it('the kinds, statuses and nodes present', () => {
    expect(kindOptions(DEVICES).map((o) => o.label)).toEqual([
      'Camera',
      'Container',
      'Heat pump',
      'Sensor',
    ])
    expect(statusesPresent(DEVICES)).toEqual(['online', 'offline', 'disabled'])
    expect(nodeOptions(DEVICES, NODES, NAMES)).toEqual([
      { id: 'agent-1', label: 'Garage' },
      { id: 'hub', label: 'Hub' },
    ])
  })
  it('no node option while the bindings are unknown; a node the directory has not named keeps its id', () => {
    expect(nodeOptions(DEVICES, null, NAMES)).toEqual([])
    expect(nodeOptions(DEVICES, NODES, null).map((o) => o.label)).toEqual(['agent-1', 'hub'])
  })
  it('a device node list is null while unknown, empty when no node serves it', () => {
    expect(deviceNodeLabels(101, null, NAMES)).toBeNull()
    expect(deviceNodeLabels(101, NODES, NAMES)).toEqual(['Garage', 'Hub'])
    expect(deviceNodeLabels(202, NODES, NAMES)).toEqual([])
  })
  it('a type id reads as words', () => {
    expect(kindLabel('heat-pump')).toBe('Heat pump')
    expect(kindLabel('camera')).toBe('Camera')
  })
})
