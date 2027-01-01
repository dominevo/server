/** The styles of a tile side by side: all of them in the room there is, at the page's proportions. */
import { describe, expect, it } from 'vitest'
import { fitGallery, GALLERY_MIN_SCALE } from '../edit/gallery-fit'
import { cellSteps } from '../page/place'

const steps = cellSteps({ columns: 4, width: 358, fontScale: 1, titled: () => false })
// A lamp: as it is, simple, with its control, and the whole card of five rows.
const LAMP = [
  { w: 2, h: 1 },
  { w: 2, h: 1 },
  { w: 2, h: 1 },
  { w: 4, h: 5 },
]

describe('fitGallery', () => {
  it('keeps the page size when everything fits', () => {
    const fit = fitGallery(LAMP.slice(0, 2), steps, { width: 358, height: 400 })
    expect(fit.scale).toBe(1)
    expect(fit.innerHeight).toBe(steps.row - 10)
  })

  it('makes the whole smaller until it is no higher than its room, never cutting a tile', () => {
    const room = { width: 290, height: 400 }
    const fit = fitGallery(LAMP, steps, room)
    expect(fit.scale).toBeLessThan(1)
    expect(fit.scale).toBeGreaterThanOrEqual(GALLERY_MIN_SCALE)
    expect(fit.innerHeight * fit.scale).toBeLessThanOrEqual(room.height)
    // The widest tile, four cells, is inside the width that wraps.
    expect(4 * steps.step - 10).toBeLessThanOrEqual(fit.innerWidth + 0.5)
    expect(fit.innerWidth * fit.scale).toBeCloseTo(room.width)
  })

  it('puts more tiles in a row as they get smaller: three small ones over the card', () => {
    const fit = fitGallery(LAMP, steps, { width: 290, height: 330 })
    // One row of one cell and the card under it, nothing else.
    expect(fit.innerHeight).toBe(steps.row - 10 + 10 + (5 * steps.row - 10))
  })

  it('stops at the smallest scale that is still read, even when that is too high', () => {
    const fit = fitGallery(LAMP, steps, { width: 290, height: 40 })
    expect(fit.scale).toBeGreaterThanOrEqual(GALLERY_MIN_SCALE)
    expect(fit.scale).toBeLessThan(GALLERY_MIN_SCALE + 0.05)
  })
})
