import { describe, expect, it } from 'vitest'
import { resolveBottomInset } from '../rn-app/media-bottom-inset.js'

describe('resolveBottomInset', () => {
  it('adds the kit inset when the host provides it', () => {
    expect(resolveBottomInset(24, () => 80, 34)).toBe(104)
  })
  it('keeps base plus the safe area on a host without the hook', () => {
    expect(resolveBottomInset(24, undefined, 34)).toBe(58)
  })
})
