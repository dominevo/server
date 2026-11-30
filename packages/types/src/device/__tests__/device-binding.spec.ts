import { describe, expect, it } from 'vitest'
import { isWrapperBinding } from '../device-binding.js'

describe('isWrapperBinding (D13)', () => {
  it('a native binding names the same addon as provider and native', () => {
    expect(isWrapperBinding({ providerAddonId: 'a', nativeAddonId: 'a' })).toBe(false)
  })

  it('a wrapper is the provider while the native is another addon, or unknown', () => {
    expect(isWrapperBinding({ providerAddonId: 'w', nativeAddonId: 'a' })).toBe(true)
    expect(isWrapperBinding({ providerAddonId: 'w', nativeAddonId: '' })).toBe(true)
  })

  it('a collection source is a wrapper even when it is the native addon', () => {
    expect(
      isWrapperBinding({ providerAddonId: 'a', nativeAddonId: 'a', collectionSource: true }),
    ).toBe(true)
  })
})
