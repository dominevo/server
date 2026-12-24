import { describe, expect, it } from 'vitest'
import { DeviceType } from '../device-type.js'
import {
  containerIdOf,
  hasOwnStateType,
  isGroupingDevice,
  isNestedUnderParent,
  isPickable,
  isStructuralContainer,
  passesRoomToChildren,
  resolveStandInChild,
  standInSourcesIgnored,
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
    {
      name: 'a container, hasFunctionCap unknown',
      meta: container,
      pickable: false,
    },
    {
      name: 'a container whose status and probe caps read as a function cap',
      meta: { ...container, hasFunctionCap: true, probed: true },
      pickable: false,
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
    {
      name: 'a heat pump, hasFunctionCap unknown',
      meta: heatPump,
      pickable: true,
    },
    {
      name: 'a vehicle, hasFunctionCap unknown',
      meta: vehicle,
      pickable: true,
    },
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

describe('isNestedUnderParent', () => {
  const host = { type: 'workload' }
  const nvr = { type: 'nvr' }
  it('nests a child of any parent type: a switch host is not only a container', () => {
    expect(isNestedUnderParent({ id: 2, type: 'switch', parentDeviceId: 1 }, host)).toBe(true)
    expect(isNestedUnderParent({ id: 2, type: 'switch', parentDeviceId: 1 }, container)).toBe(true)
  })
  it('a child without a parent is never nested', () => {
    expect(isNestedUnderParent({ id: 2, type: 'switch', parentDeviceId: null }, host)).toBe(false)
    expect(isNestedUnderParent({ id: 2, type: 'switch' }, host)).toBe(false)
  })
  it('a role-less child of an NVR is a primary row; a role always nests', () => {
    expect(isNestedUnderParent({ id: 2, type: 'camera', parentDeviceId: 1 }, nvr)).toBe(false)
    expect(isNestedUnderParent({ id: 2, type: 'camera', role: null, parentDeviceId: 1 }, nvr)).toBe(
      false,
    )
    expect(
      isNestedUnderParent({ id: 2, type: 'siren', role: 'siren', parentDeviceId: 1 }, nvr),
    ).toBe(true)
  })
})

describe('passesRoomToChildren', () => {
  it('is true for a structural container and for a device that absorbed a folded child', () => {
    expect(passesRoomToChildren(container)).toBe(true)
    expect(passesRoomToChildren({ type: DeviceType.Lock, foldedChildKeys: ['ep1'] })).toBe(true)
  })

  it('is false for a camera, a plain device, an empty fold list and an unknown device', () => {
    expect(passesRoomToChildren(camera)).toBe(false)
    expect(passesRoomToChildren({ type: DeviceType.Lock })).toBe(false)
    expect(passesRoomToChildren({ type: DeviceType.Lock, foldedChildKeys: [] })).toBe(false)
    expect(passesRoomToChildren(null)).toBe(false)
  })

  it('never follows "has children": a camera that folded nothing keeps its room', () => {
    expect(
      passesRoomToChildren({
        type: DeviceType.Camera,
        foldedChildKeys: undefined,
      }),
    ).toBe(false)
  })
})

describe('resolveStandInChild (planning#1524)', () => {
  const children = [
    { id: 11, stableId: 'p-update', type: DeviceType.Update, name: 'Firmware' },
    { id: 12, stableId: 'p-temp', type: DeviceType.Sensor, name: 'Temperature' },
  ]

  it('a structural container is drawn as the child the shared resolver picks', () => {
    const box = { type: DeviceType.Container, stableId: 'p', name: 'Thermostat' }
    expect(resolveStandInChild(box, children)?.id).toBe(11)
  })

  it('a device that is its own function keeps itself, whatever children it carries', () => {
    for (const type of [DeviceType.Climate, DeviceType.Cover, DeviceType.Switch]) {
      expect(resolveStandInChild({ type, stableId: 'p', name: 'Thermostat' }, children)).toBeNull()
    }
  })

  it('a pick or a preference left from when the device was a container no longer applies', () => {
    const folded = {
      type: DeviceType.Climate,
      stableId: 'p',
      name: 'Thermostat',
      primaryChildEntityId: 'p-temp',
      primaryChildPreference: ['update'],
    }
    expect(resolveStandInChild(folded, children)).toBeNull()
    const pump = { type: DeviceType.HeatPump, stableId: 'p', primaryChildEntityId: 'p-temp' }
    expect(resolveStandInChild(pump, children)).toBeNull()
    // What was left behind is named, so the hub can say it once.
    expect(standInSourcesIgnored(folded)).toEqual(['pick', 'preference'])
    expect(standInSourcesIgnored(pump)).toEqual(['pick'])
    expect(standInSourcesIgnored({ ...folded, type: DeviceType.Container })).toEqual([])
    expect(standInSourcesIgnored({ type: DeviceType.Climate, stableId: 'p' })).toEqual([])
    expect(
      standInSourcesIgnored({
        type: DeviceType.Climate,
        primaryChildEntityId: null,
        primaryChildPreference: [],
      }),
    ).toEqual([])
    // The same pick on a container still decides.
    expect(resolveStandInChild({ ...folded, type: DeviceType.Container }, children)?.id).toBe(12)
  })

  it('a parent whose type is not known is not a container', () => {
    expect(resolveStandInChild({ type: undefined }, children)).toBeNull()
  })
})
