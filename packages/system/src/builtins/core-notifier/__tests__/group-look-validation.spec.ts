/**
 * The save rule of a group's look (planning#1259, planning#1281).
 *
 * Disarm: drop `image` from the keys `validateGroupLook` reads and a malformed image is saved;
 * drop the `null` skip and a cleared image (written back as null) is refused.
 */
import { describe, expect, it } from 'vitest'
import { validateGroupLook } from '../group-instances.js'

describe('validateGroupLook', () => {
  it('accepts an image reference, a cleared image and no look at all', () => {
    expect(() =>
      validateGroupLook({ image: { hash: '0123456789ab', mime: 'image/png' } }),
    ).not.toThrow()
    expect(() => validateGroupLook({ glyph: 'camera', image: null })).not.toThrow()
    expect(() => validateGroupLook({})).not.toThrow()
  })
  it('refuses an image that is not a 12-hex PNG reference', () => {
    expect(() =>
      validateGroupLook({ image: { hash: '../etc/passwd', mime: 'image/png' } }),
    ).toThrow()
    expect(() =>
      validateGroupLook({ image: { hash: '0123456789ab', mime: 'image/gif' } }),
    ).toThrow()
    expect(() => validateGroupLook({ image: 'asset:0123456789ab' })).toThrow()
  })
})
