/**
 * The save rule of a group's look (planning#1259, planning#1281).
 *
 * The image is not a form value, so the rule does not read it: a stored legacy `{hash,mime}` image
 * must not block an ordinary edit. Disarm: put `image` back among the keys `validateGroupLook`
 * reads and the legacy image refuses a rename again; drop `glyph`/`color` and a bad look is saved.
 */
import { describe, expect, it } from 'vitest'
import { validateGroupLook } from '../group-instances.js'

describe('validateGroupLook', () => {
  it('accepts an image reference, a cleared image and no look at all', () => {
    expect(() =>
      validateGroupLook({
        image: {
          artifactId: `art_${'a'.repeat(22)}`,
          original: { artifactId: `art_${'b'.repeat(22)}`, crop: { x: 0, y: 0, size: 1 } },
        },
      }),
    ).not.toThrow()
    expect(() => validateGroupLook({ glyph: 'camera', image: null })).not.toThrow()
    expect(() => validateGroupLook({})).not.toThrow()
  })
  it('ignores the image whatever it holds, the legacy form included', () => {
    expect(() =>
      validateGroupLook({ image: { hash: '0123456789ab', mime: 'image/png' } }),
    ).not.toThrow()
    expect(() => validateGroupLook({ image: 'asset:0123456789ab' })).not.toThrow()
  })
  it('still refuses an unknown icon and a colour that is not #RRGGBB', () => {
    expect(() => validateGroupLook({ glyph: 'not-an-icon-xyz' })).toThrow()
    expect(() => validateGroupLook({ color: 'red' })).toThrow()
  })
})
