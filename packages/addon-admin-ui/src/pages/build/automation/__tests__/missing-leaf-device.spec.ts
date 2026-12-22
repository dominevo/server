import type { AutomationLeaf } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { leafWithDeviceRemoved, leafWithDeviceReplaced } from '../missing-leaf-device'

const DETECT: AutomationLeaf = {
  kind: 'detection',
  subjects: [{ macro: 'person' }],
  deviceIds: [9, 4],
}
const BECOMES: AutomationLeaf = {
  kind: 'device-becomes',
  deviceId: 9,
  cap: 'motion',
  fieldPath: 'motion',
  becomes: true,
}

describe('missing-leaf-device', () => {
  it('replaces the device a leaf names and keeps the rest of the leaf', () => {
    const next = leafWithDeviceReplaced(BECOMES, 9, 21)
    expect(next).toMatchObject({ kind: 'device-becomes', deviceId: 21, cap: 'motion' })
  })

  it('a leaf that names a single device is removed as a row, not trimmed', () => {
    expect(leafWithDeviceRemoved(BECOMES, 9)).toBeNull()
  })
  it('a leaf that watches several devices loses only the missing one', () => {
    expect(leafWithDeviceRemoved(DETECT, 9)).toMatchObject({ kind: 'detection', deviceIds: [4] })
  })

  it('replacing a device that is already listed does not duplicate it', () => {
    expect(leafWithDeviceReplaced(DETECT, 9, 4)).toMatchObject({ deviceIds: [4] })
  })
})
