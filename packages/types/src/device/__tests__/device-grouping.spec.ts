import { describe, expect, it } from 'vitest'
import { DeviceType } from '../device-type.js'
import {
  containerIdOf,
  DIAGNOSTIC_CAPS,
  hasOwnStateType,
  isGroupingDevice,
  isPickable,
  isStructuralContainer,
} from '../device-grouping.js'

const container = { type: DeviceType.Container }
const heatPump = { type: DeviceType.HeatPump }
const vehicle = { type: DeviceType.Vehicle }
const camera = { type: DeviceType.Camera }
const plainSwitch = { type: DeviceType.Switch }

describe('isGroupingDevice', () => {
  it('is true for a container and for the types that declare a primary child', () => {
    expect(isGroupingDevice(container)).toBe(true)
    expect(isGroupingDevice(heatPump)).toBe(true)
    expect(isGroupingDevice(vehicle)).toBe(true)
  })
  it('is false for a camera, a plain switch and an unknown device', () => {
    expect(isGroupingDevice(camera)).toBe(false)
    expect(isGroupingDevice(plainSwitch)).toBe(false)
    expect(isGroupingDevice(undefined)).toBe(false)
    expect(isGroupingDevice(null)).toBe(false)
  })
})

describe('isStructuralContainer', () => {
  it('is Container only, never a declared type', () => {
    expect(isStructuralContainer(container)).toBe(true)
    expect(isStructuralContainer(heatPump)).toBe(false)
    expect(isStructuralContainer(vehicle)).toBe(false)
    expect(isStructuralContainer(camera)).toBe(false)
  })
})

describe('isPickable', () => {
  const diagnosticOnly = [...DIAGNOSTIC_CAPS]
  const table: ReadonlyArray<{
    readonly name: string
    readonly meta: Parameters<typeof isPickable>[0]
    readonly pickable: boolean
  }> = [
    { name: 'a container, caps unknown', meta: container, pickable: false },
    {
      name: 'a container, empty cap list',
      meta: { ...container, caps: [] },
      pickable: false,
    },
    {
      name: 'a container with diagnostic caps only',
      meta: { ...container, caps: diagnosticOnly },
      pickable: false,
    },
    {
      name: 'a container with a function cap of its own',
      meta: { ...container, caps: ['battery', 'switch'] },
      pickable: true,
    },
    {
      name: 'a non-container with diagnostic caps only',
      meta: { ...plainSwitch, caps: ['battery', 'network-link'] },
      pickable: false,
    },
    {
      name: 'a normal sensor with a function cap beside a diagnostic one',
      meta: { type: DeviceType.Sensor, caps: ['battery', 'temperature'] },
      pickable: true,
    },
    { name: 'a camera, caps unknown', meta: camera, pickable: true },
    {
      name: 'a camera, caps null',
      meta: { ...camera, caps: null },
      pickable: true,
    },
    {
      name: 'a camera, empty cap list (not yet known)',
      meta: { ...camera, caps: [] },
      pickable: true,
    },
    { name: 'a heat pump, caps unknown', meta: heatPump, pickable: true },
    { name: 'a vehicle, caps unknown', meta: vehicle, pickable: true },
    { name: 'an unknown device', meta: undefined, pickable: false },
    { name: 'a null device', meta: null, pickable: false },
  ]
  it.each(table)('$name -> $pickable', ({ meta, pickable }) => {
    expect(isPickable(meta)).toBe(pickable)
  })
})

describe('hasOwnStateType', () => {
  it('excludes Container only', () => {
    expect(hasOwnStateType(DeviceType.Container)).toBe(false)
    expect(hasOwnStateType(DeviceType.HeatPump)).toBe(true)
    expect(hasOwnStateType(DeviceType.Camera)).toBe(true)
    expect(hasOwnStateType(DeviceType.Switch)).toBe(true)
  })
})

describe('containerIdOf', () => {
  it('names the parent, else itself when it is a container, else nothing', () => {
    expect(containerIdOf(camera, 5, 9)).toBe(9)
    expect(containerIdOf(container, 5, null)).toBe(5)
    expect(containerIdOf(heatPump, 5, undefined)).toBeNull()
    expect(containerIdOf(undefined, 5, undefined)).toBeNull()
  })
})
