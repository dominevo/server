/**
 * The "10" inside the back / forward arrows: on a phone, in landscape and in a computer's row the
 * digits stay clear of the arrowhead and inside the circle (the 13 px digits in a 28 px glyph
 * touched the arrowhead on both sides).
 */
import { describe, expect, it } from 'vitest'
import { SKIP_GLYPH, skipDigitsClearance, type SkipGlyph } from '../media-skip-glyph.js'

const MIN_CLEAR_PX = 1.5

describe('the ten inside a skip arrow', () => {
  it.each(Object.entries(SKIP_GLYPH))('clears the arrowhead in the %s form', (_form, glyph) => {
    expect(skipDigitsClearance(glyph).arrowhead).toBeGreaterThanOrEqual(MIN_CLEAR_PX)
  })

  it.each(Object.entries(SKIP_GLYPH))('stays inside the circle in the %s form', (_form, glyph) => {
    expect(skipDigitsClearance(glyph).circle).toBeGreaterThanOrEqual(MIN_CLEAR_PX)
  })

  it('the sizes that touched the arrowhead are measured as touching', () => {
    const phoneBefore: SkipGlyph = { icon: 28, digits: 13, drop: 0 }
    const rowBefore: SkipGlyph = { icon: 24, digits: 9, drop: 0 }
    expect(skipDigitsClearance(phoneBefore).arrowhead).toBeLessThan(0)
    expect(skipDigitsClearance(rowBefore).arrowhead).toBeLessThan(0)
  })
})
