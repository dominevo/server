import { describe, expect, it } from 'vitest'
import {
  centeredCrop,
  clampCrop,
  MIN_CROP_SIZE,
  moveCrop,
  resizeCrop,
  sideFractions,
} from '../image-crop-math'

const LANDSCAPE = { width: 1200, height: 800 }
const PORTRAIT = { width: 600, height: 900 }

describe('image crop math', () => {
  it('the side is a fraction of the SHORTER side, so it spans less of the longer axis', () => {
    expect(sideFractions(1, LANDSCAPE)).toEqual({ w: 800 / 1200, h: 1 })
    expect(sideFractions(0.5, PORTRAIT)).toEqual({ w: 0.5, h: 300 / 900 })
  })

  it('the biggest centred square of a landscape is inset on x and flush on y', () => {
    const crop = centeredCrop(LANDSCAPE)
    expect(crop.size).toBe(1)
    expect(crop.y).toBe(0)
    expect(crop.x).toBeCloseTo((1 - 800 / 1200) / 2, 3)
  })

  it('a portrait is centred on y', () => {
    const crop = centeredCrop(PORTRAIT)
    expect(crop.x).toBe(0)
    expect(crop.y).toBeCloseTo((1 - 600 / 900) / 2, 3)
  })

  it('a square never pokes past the image, and rounding goes down', () => {
    const crop = clampCrop({ x: 0.9, y: 0.9, size: 0.5 }, LANDSCAPE)
    const side = sideFractions(crop.size, LANDSCAPE)
    expect(crop.x + side.w).toBeLessThanOrEqual(1)
    expect(crop.y + side.h).toBeLessThanOrEqual(1)
  })

  it('a size below the floor or above 1 is brought back', () => {
    expect(clampCrop({ x: 0, y: 0, size: 0.001 }, LANDSCAPE).size).toBe(MIN_CROP_SIZE)
    expect(clampCrop({ x: 0, y: 0, size: 3 }, LANDSCAPE).size).toBe(1)
  })

  it('moving is clamped at the edges', () => {
    const moved = moveCrop({ x: 0.1, y: 0, size: 0.5 }, -1, -1, LANDSCAPE)
    expect(moved).toEqual({ x: 0, y: 0, size: 0.5 })
  })

  it('resizing keeps the centre of the square', () => {
    const before = { x: 0.3, y: 0.2, size: 0.4 }
    const after = resizeCrop(before, 0.2, LANDSCAPE)
    const a = sideFractions(before.size, LANDSCAPE)
    const b = sideFractions(after.size, LANDSCAPE)
    expect(after.x + b.w / 2).toBeCloseTo(before.x + a.w / 2, 2)
    expect(after.y + b.h / 2).toBeCloseTo(before.y + a.h / 2, 2)
  })
})
