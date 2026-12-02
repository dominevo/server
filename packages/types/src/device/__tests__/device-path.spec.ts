import { describe, expect, it } from 'vitest'
import { customizeDevicePath, devicePath } from '../device-path.js'

describe('devicePath', () => {
  it('builds the device page path from a numeric or string id', () => {
    expect(devicePath(42)).toBe('/devices/42')
    expect(devicePath('42')).toBe('/devices/42')
  })

  it('opens a tab through ?tab=', () => {
    expect(devicePath(7, { tab: 'history' })).toBe('/devices/7?tab=history')
    expect(devicePath(7, { tab: '' })).toBe('/devices/7')
  })

  it('escapes what is not a path segment', () => {
    expect(devicePath('a/b')).toBe('/devices/a%2Fb')
    expect(devicePath(1, { tab: 'a&b' })).toBe('/devices/1?tab=a%26b')
  })

  it('names the Customize tab', () => {
    expect(customizeDevicePath(4127)).toBe('/devices/4127?tab=customize')
  })
})
