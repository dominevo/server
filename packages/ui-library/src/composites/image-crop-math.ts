/**
 * The arithmetic of a square crop, in the artifact store's own terms: `x` / `y` are the top-left
 * corner as a fraction of the image's width / height, `size` is the side as a fraction of the
 * SHORTER side. The crop editor and the preset import both go through here, so one convention.
 */
import type { GroupImageCrop } from '@dominevo/types'

export interface ImageDimensions {
  readonly width: number
  readonly height: number
}

/** The smallest square the editor lets the person cut: a tenth of the shorter side. */
export const MIN_CROP_SIZE = 0.1

const PRECISION = 10_000

/** Round DOWN, so a rounded crop never pokes past the image edge. */
function floor4(value: number): number {
  return Math.floor(value * PRECISION) / PRECISION
}

/** The square's side as a fraction of the image's width and of its height. */
export function sideFractions(
  size: number,
  image: ImageDimensions,
): { readonly w: number; readonly h: number } {
  const shorter = Math.min(image.width, image.height)
  return {
    w: (size * shorter) / image.width,
    h: (size * shorter) / image.height,
  }
}

/** Keep the square inside the image: size within bounds, corner within the room that is left. */
export function clampCrop(crop: GroupImageCrop, image: ImageDimensions): GroupImageCrop {
  const size = floor4(Math.min(1, Math.max(MIN_CROP_SIZE, crop.size)))
  const side = sideFractions(size, image)
  return {
    x: floor4(Math.min(Math.max(0, crop.x), Math.max(0, 1 - side.w))),
    y: floor4(Math.min(Math.max(0, crop.y), Math.max(0, 1 - side.h))),
    size,
  }
}

/** The square of `size` in the middle of the image; `size` 1 is the biggest one. */
export function centeredCrop(image: ImageDimensions, size = 1): GroupImageCrop {
  const side = sideFractions(size, image)
  return clampCrop({ x: (1 - side.w) / 2, y: (1 - side.h) / 2, size }, image)
}

/** Slide the square by a fraction of the image's width and height. */
export function moveCrop(
  crop: GroupImageCrop,
  dx: number,
  dy: number,
  image: ImageDimensions,
): GroupImageCrop {
  return clampCrop({ ...crop, x: crop.x + dx, y: crop.y + dy }, image)
}

/** Grow or shrink the square around its own centre. */
export function resizeCrop(
  crop: GroupImageCrop,
  size: number,
  image: ImageDimensions,
): GroupImageCrop {
  const before = sideFractions(crop.size, image)
  const after = sideFractions(Math.min(1, Math.max(MIN_CROP_SIZE, size)), image)
  return clampCrop(
    {
      x: crop.x + (before.w - after.w) / 2,
      y: crop.y + (before.h - after.h) / 2,
      size,
    },
    image,
  )
}
