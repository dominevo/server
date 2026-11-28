import { describe, it, expect } from 'vitest'
import { DeviceType } from '@dominevo/types'
import { mapHaEntityToDominevo } from '../ha-domain-mapping.js'

describe('ha-domain-mapping — button / input_button (Phase C4)', () => {
  it('button.* → DeviceType.Button, capabilities: [button]', () => {
    const m = mapHaEntityToDominevo({ domain: 'button', deviceClass: null, attributes: {} })
    expect(m).not.toBeNull()
    expect(m?.deviceType).toBe(DeviceType.Button)
    expect(m?.role).toBeNull()
    expect(m?.capabilities).toEqual(['button'])
  })

  it('input_button.* → DeviceType.Button, capabilities: [button]', () => {
    const m = mapHaEntityToDominevo({ domain: 'input_button', deviceClass: null, attributes: {} })
    expect(m).not.toBeNull()
    expect(m?.deviceType).toBe(DeviceType.Button)
    expect(m?.role).toBeNull()
    expect(m?.capabilities).toEqual(['button'])
  })
})
