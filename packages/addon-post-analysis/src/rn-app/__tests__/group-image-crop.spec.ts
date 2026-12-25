import { describe, expect, it } from 'vitest'
import {
  MIN_CROP_SIZE,
  centeredCrop,
  gestureCrop,
  pictureBox,
  resizeCrop,
  sizeOfZoom,
  zoomOf,
} from '../group-image-crop.js'

const WIDE = { width: 1600, height: 800 }
const TALL = { width: 300, height: 1200 }

describe('the square of a picture that is the face of a group', () => {
  it('starts in the middle, as large as the shorter side', () => {
    expect(centeredCrop(WIDE)).toEqual({ x: 0.25, y: 0, size: 1 })
    expect(centeredCrop(TALL)).toEqual({ x: 0, y: 0.375, size: 1 })
  })
  it('grows and shrinks around its own centre, and stops at the smallest', () => {
    expect(resizeCrop(centeredCrop(WIDE), 0.5, WIDE)).toEqual({ x: 0.375, y: 0.25, size: 0.5 })
    expect(resizeCrop(centeredCrop(WIDE), 0.001, WIDE).size).toBe(MIN_CROP_SIZE)
  })
  it('is what stands under the mask: the picture is placed so that the square fills it', () => {
    const box = pictureBox({ x: 0.25, y: 0, size: 1 }, WIDE, 200)
    expect(box).toEqual({ left: -100, top: -0, width: 400, height: 200 })
  })
})

describe('the fingers on the picture', () => {
  const crop = centeredCrop(WIDE, 0.5)
  it('move it with the finger: to the right shows more of the left', () => {
    // At this size the picture is 800 px wide under a 200 px mask.
    const next = gestureCrop({ crop, fingers: [{ x: 10, y: 10 }] }, [{ x: 90, y: 10 }], WIDE, 200)
    expect(next).toEqual({ x: 0.275, y: 0.25, size: 0.5 })
  })
  it('cannot drag the picture out from under the mask', () => {
    const next = gestureCrop({ crop, fingers: [{ x: 0, y: 0 }] }, [{ x: 9e3, y: -9e3 }], WIDE, 200)
    expect(next).toEqual({ x: 0, y: 0.5, size: 0.5 })
  })
  it('enlarge it when they go apart', () => {
    const fingers = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]
    const apart = [
      { x: -50, y: 0 },
      { x: 150, y: 0 },
    ]
    expect(gestureCrop({ crop, fingers }, apart, WIDE, 200)).toEqual({
      x: 0.4375,
      y: 0.375,
      size: 0.25,
    })
  })
  it('change nothing in the instant a second one lands', () => {
    const two = [
      { x: 0, y: 0 },
      { x: 9, y: 9 },
    ]
    expect(gestureCrop({ crop, fingers: [{ x: 0, y: 0 }] }, two, WIDE, 200)).toBe(crop)
  })
})

it('gives the slider the whole range, both ways', () => {
  expect(sizeOfZoom(0)).toBe(1)
  expect(sizeOfZoom(1)).toBeCloseTo(MIN_CROP_SIZE)
  expect(zoomOf(sizeOfZoom(0.4))).toBeCloseTo(0.4)
  expect(sizeOfZoom(7)).toBeCloseTo(MIN_CROP_SIZE)
})
