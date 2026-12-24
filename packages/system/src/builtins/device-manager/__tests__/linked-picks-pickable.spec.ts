import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type LinkedPickDevice, refusedLinkedPicks } from '../device-linked-devices.js'

function refusals(fleet: ReadonlyMap<number, LinkedPickDevice>) {
  return refusedLinkedPicks({
    selfId: 1,
    picked: [...fleet.keys()],
    persisted: [],
    fleet,
  })
}

describe('refusedLinkedPicks derives a pick from the hub-reported hasFunctionCap', () => {
  it('refuses a probed diagnostic-only device by name and keeps one with a function cap', () => {
    const fleet = new Map<number, LinkedPickDevice>([
      [10, { type: DeviceType.Switch, hasFunctionCap: false, probed: true }],
      [11, { type: DeviceType.Sensor, hasFunctionCap: true, probed: true }],
    ])
    expect(refusals(fleet)).toEqual([{ deviceId: 10, reason: 'diagnostic-only' }])
  })

  it('treats unknown as unknown: a camera stays a pick, a container stays refused', () => {
    const fleet = new Map<number, LinkedPickDevice>([
      [10, { type: DeviceType.Camera, probed: true }],
      [12, { type: DeviceType.Container, probed: true }],
    ])
    expect(refusals(fleet)).toEqual([{ deviceId: 12, reason: 'container' }])
  })

  it('refuses a container even when its status and probe caps read as a function cap', () => {
    const fleet = new Map<number, LinkedPickDevice>([
      [12, { type: DeviceType.Container, hasFunctionCap: true, probed: true }],
    ])
    expect(refusals(fleet)).toEqual([{ deviceId: 12, reason: 'container' }])
  })

  it('keeps a container that is already in the stored list', () => {
    const fleet = new Map<number, LinkedPickDevice>([
      [12, { type: DeviceType.Container, hasFunctionCap: true, probed: true }],
    ])
    expect(refusedLinkedPicks({ selfId: 1, picked: [12], persisted: [12], fleet })).toEqual([])
  })

  it('does not refuse a partial cap set while the device is not probed', () => {
    const fleet = new Map<number, LinkedPickDevice>([
      [10, { type: DeviceType.Switch, hasFunctionCap: false, probed: false }],
      [11, { type: DeviceType.Switch, hasFunctionCap: false }],
    ])
    expect(refusals(fleet)).toEqual([])
  })
})
