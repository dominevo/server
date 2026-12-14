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

describe('refusedLinkedPicks derives a pick from caps', () => {
  it('refuses a diagnostic-only device by name and keeps one with a function cap', () => {
    const fleet = new Map<number, LinkedPickDevice>([
      [10, { type: DeviceType.Switch, caps: ['battery', 'network-link'] }],
      [11, { type: DeviceType.Sensor, caps: ['battery', 'temperature'] }],
    ])
    expect(refusals(fleet)).toEqual([{ deviceId: 10, reason: 'diagnostic-only' }])
  })

  it('treats an unknown cap list as unknown: a camera stays a pick, a container stays refused', () => {
    const fleet = new Map<number, LinkedPickDevice>([
      [10, { type: DeviceType.Camera }],
      [11, { type: DeviceType.Camera, caps: [] }],
      [12, { type: DeviceType.Container }],
    ])
    expect(refusals(fleet)).toEqual([{ deviceId: 12, reason: 'container' }])
  })
})
