import { describe, expect, it } from 'vitest'
import { movedStoredDevice, withoutStoredDevice } from '../stored-exposure.js'

const entry = (deviceId: number) => ({ deviceId, exposedAt: 1 })

describe('stored exposure of a skill that is not running', () => {
  it('moves the device onto the new id and keeps the rest', () => {
    const out = movedStoredDevice([entry(1), entry(2)], 1, 9)
    expect(out.merged).toBe(false)
    expect(out.devices.map((d) => d.deviceId)).toEqual([9, 2])
  })

  it('a skill already exposing the target just drops the source', () => {
    const out = movedStoredDevice([entry(1), entry(9)], 1, 9)
    expect(out.merged).toBe(true)
    expect(out.devices.map((d) => d.deviceId)).toEqual([9])
  })

  it('drops one device', () => {
    expect(withoutStoredDevice([entry(1), entry(2)], 1).map((d) => d.deviceId)).toEqual([2])
  })
})
