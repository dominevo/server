/**
 * `resolveDeviceIconKey` (planning#1297): one resolver for the admin's rows and the hub's
 * notification controls. Disarm: drop a level and its case fails.
 */
import { describe, expect, it } from 'vitest'
import { resolveDeviceIconKey } from '../device-icon.js'

describe('resolveDeviceIconKey', () => {
  it('the per-device override wins over the role default, the role and the type', () => {
    expect(
      resolveDeviceIconKey({
        type: 'switch',
        role: 'outlet',
        displayIcon: 'car',
        roleIcons: { outlet: 'fan' },
      }),
    ).toBe('car')
  })

  it("the operator's role default wins over the built-in role icon", () => {
    expect(
      resolveDeviceIconKey({ type: 'switch', role: 'outlet', roleIcons: { outlet: 'fan' } }),
    ).toBe('fan')
  })

  it('a role default for another role does not apply', () => {
    expect(
      resolveDeviceIconKey({ type: 'switch', role: 'outlet', roleIcons: { siren: 'fan' } }),
    ).toBe('plug')
  })

  it('the built-in role icon wins over the type', () => {
    expect(resolveDeviceIconKey({ type: 'switch', role: 'outlet' })).toBe('plug')
  })

  it('a type alone takes the type icon; an unknown role is drawn as its type', () => {
    expect(resolveDeviceIconKey({ type: 'switch' })).toBe('toggle-left')
    expect(resolveDeviceIconKey({ type: 'switch', role: 'no-such-role' })).toBe('toggle-left')
  })

  it('an override or role default the catalog does not know falls through', () => {
    expect(
      resolveDeviceIconKey({
        type: 'switch',
        role: 'outlet',
        displayIcon: 'not-an-icon',
        roleIcons: { outlet: 'also-not-an-icon' },
      }),
    ).toBe('plug')
  })
})
