import { describe, expect, it } from 'vitest'
import { INTERFACE_SCALE, INTERFACE_SIZES, readInterfaceSize } from '../interface-size'

describe('readInterfaceSize', () => {
  it('treats a missing row or field as the default, readable', () => {
    expect(readInterfaceSize(undefined)).toEqual({ value: 'default', parsed: true })
    expect(readInterfaceSize(null)).toEqual({ value: 'default', parsed: true })
    expect(readInterfaceSize({})).toEqual({ value: 'default', parsed: true })
  })

  it('reads each size', () => {
    for (const size of INTERFACE_SIZES) {
      expect(readInterfaceSize({ size })).toEqual({ value: size, parsed: true })
    }
  })

  it('marks a field of the wrong shape unreadable, so it is never overwritten', () => {
    expect(readInterfaceSize({ size: 'huge' }).parsed).toBe(false)
    expect(readInterfaceSize('large').parsed).toBe(false)
    expect(readInterfaceSize([]).parsed).toBe(false)
  })
})

describe('INTERFACE_SCALE', () => {
  it('leaves the default untouched and orders compact < default < large', () => {
    expect(INTERFACE_SCALE.default).toBe(1)
    expect(INTERFACE_SCALE.compact).toBeLessThan(1)
    expect(INTERFACE_SCALE.large).toBeGreaterThan(1)
  })
})
