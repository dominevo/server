import { describe, expect, it } from 'vitest'
import { DeviceType } from '../device-type.js'
import {
  containerIdOf,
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
  const table: ReadonlyArray<{
    readonly name: string
    readonly meta: Parameters<typeof isPickable>[0]
    readonly pickable: boolean
  }> = [
    { name: 'a container, hasFunctionCap unknown', meta: container, pickable: false },
    {
      name: 'a container with a function cap of its own',
      meta: { ...container, hasFunctionCap: true },
      pickable: true,
    },
    {
      name: 'a container with diagnostic caps only',
      meta: { ...container, hasFunctionCap: false, probed: true },
      pickable: false,
    },
    {
      name: 'a non-container with diagnostic caps only',
      meta: { ...plainSwitch, hasFunctionCap: false, probed: true },
      pickable: false,
    },
    {
      name: 'a non-container with a false flag while NOT probed (partial caps)',
      meta: { ...plainSwitch, hasFunctionCap: false, probed: false },
      pickable: true,
    },
    {
      name: 'a non-container with a false flag and no probed field',
      meta: { ...plainSwitch, hasFunctionCap: false },
      pickable: true,
    },
    {
      name: 'a sensor with a function cap',
      meta: { type: DeviceType.Sensor, hasFunctionCap: true },
      pickable: true,
    },
    { name: 'a camera, hasFunctionCap unknown', meta: camera, pickable: true },
    {
      name: 'a camera, hasFunctionCap explicitly undefined',
      meta: { ...camera, hasFunctionCap: undefined },
      pickable: true,
    },
    { name: 'a heat pump, hasFunctionCap unknown', meta: heatPump, pickable: true },
    { name: 'a vehicle, hasFunctionCap unknown', meta: vehicle, pickable: true },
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
