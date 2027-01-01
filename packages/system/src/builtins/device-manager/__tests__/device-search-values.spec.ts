/**
 * What the device search says about a value (planning#1804): a number whose
 * cap leaves the quantity to the device answers the device's stored one, and a
 * clock is not a value somebody picks.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  ALL_CAPABILITY_DEFINITIONS,
  type CapabilityDefinition,
  type DeviceInfo,
  DeviceType,
  numericSensorCapability,
  weatherStationCapability,
} from '@dominevo/types'
import { searchDevices, type DeviceSearchDeps } from '../device-search.js'
import { searchFieldsOf, shippedKindNames } from '../device-search-sources.js'

function dev(id: number): DeviceInfo {
  return {
    id,
    stableId: `s${id}`,
    addonId: 'fake',
    type: DeviceType.Sensor,
    name: `Device ${id}`,
    location: null,
    disabled: false,
    parentDeviceId: null,
    online: true,
    features: [],
    isCamera: false,
    config: {},
  }
}

describe('the quantity of a number that leaves it to the device', () => {
  it('is the stored one, and absent when the device has none', async () => {
    const deps: DeviceSearchDeps = {
      listDevices: async () => [dev(1), dev(2)],
      listAreas: async () => [],
      boundCaps: async (ids) => new Map(ids.map((id) => [id, ['numeric-sensor']])),
      fieldsOf: (cap) => searchFieldsOf(cap, numericSensorCapability),
      readStatus: async () => ({}),
      storedQuantities: async () => new Map([[1, 'temperature']]),
      integrationLabels: async () => new Map(),
      kindNames: shippedKindNames(),
      logger: { warn: vi.fn() },
    }
    const found = await searchDevices(deps, { requires: { caps: ['numeric-sensor'] } })
    const values = found.items.map((item) => item.values.map((v) => [v.path, v.quantity ?? null]))
    expect(values).toEqual([[['value', 'temperature']], [['value', null]]])
  })
})

describe('clock fields', () => {
  it('a station offers its readings and not when it read them', () => {
    const paths = searchFieldsOf('weather-station', weatherStationCapability)?.fields.map(
      (f) => f.path,
    )
    expect(paths).toContain('temperature')
    expect(paths).not.toContain('lastFetchedAt')
  })

  it('no capability offers a field it declares a clock', () => {
    const offered = ALL_CAPABILITY_DEFINITIONS.flatMap((def: CapabilityDefinition) => {
      const clocks = new Set(def.volatileStateFields)
      return (searchFieldsOf(def.name, def)?.fields ?? [])
        .filter((f) => f.item !== true && clocks.has(f.path))
        .map((f) => `${def.name}.${f.path}`)
    })
    expect(offered).toEqual([])
  })
})
