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
  it('keeps a container unpicked without a cap list, and with only diagnostic caps', () => {
    expect(isPickable(container)).toBe(false)
    expect(isPickable({ ...container, caps: [] })).toBe(false)
    expect(isPickable({ ...container, caps: [...DIAGNOSTIC_CAPS] })).toBe(false)
  })
  it('makes a container pickable once it carries a function cap', () => {
    expect(isPickable({ ...container, caps: ['battery', 'switch'] })).toBe(true)
  })
  it('keeps a declared grouping type, a camera and a switch pickable', () => {
    expect(isPickable(heatPump)).toBe(true)
    expect(isPickable(vehicle)).toBe(true)
    expect(isPickable(camera)).toBe(true)
    expect(isPickable({ ...plainSwitch, caps: ['battery'] })).toBe(true)
  })
  it('is false for an unknown device', () => {
    expect(isPickable(undefined)).toBe(false)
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
