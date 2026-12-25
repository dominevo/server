/**
 * group-image-crop — the arithmetic of a group's face, in the hub's own terms (D1196): `x` / `y` are the top-left
 * corner of the square as a fraction of the picture's width / height, `size` is its side as a fraction of the SHORTER
 * side. The square is what the round mask holds, so the picture moves and grows behind a mask that stands still.
 */

export interface GroupImageCrop {
  readonly x: number
  readonly y: number
  readonly size: number
}
export interface ImageDimensions {
  readonly width: number
  readonly height: number
}
export interface Point {
  readonly x: number
  readonly y: number
}

/** The smallest square the hub's own editor cuts: a tenth of the shorter side. */
export const MIN_CROP_SIZE = 0.1
const PRECISION = 10_000

/** Round DOWN, so a rounded crop never pokes past the edge. */
const floor4 = (value: number): number => Math.floor(value * PRECISION) / PRECISION
const between = (low: number, value: number, high: number): number =>
  Math.min(high, Math.max(low, value))

/** The square's side as a fraction of the picture's width and of its height. */
function sideFractions(size: number, image: ImageDimensions): { w: number; h: number } {
  const side = size * Math.min(image.width, image.height)
  return { w: side / image.width, h: side / image.height }
}

function clampCrop(crop: GroupImageCrop, image: ImageDimensions): GroupImageCrop {
  const size = floor4(between(MIN_CROP_SIZE, crop.size, 1))
  const side = sideFractions(size, image)
  return {
    x: floor4(between(0, crop.x, Math.max(0, 1 - side.w))),
    y: floor4(between(0, crop.y, Math.max(0, 1 - side.h))),
    size,
  }
}

/** The square in the middle; the biggest one unless told otherwise. */
export function centeredCrop(image: ImageDimensions, size = 1): GroupImageCrop {
  const side = sideFractions(size, image)
  return clampCrop({ x: (1 - side.w) / 2, y: (1 - side.h) / 2, size }, image)
}

/** Grow or shrink the square around its own centre. */
export function resizeCrop(
  crop: GroupImageCrop,
  size: number,
  image: ImageDimensions,
): GroupImageCrop {
  const next = between(MIN_CROP_SIZE, size, 1)
  const before = sideFractions(crop.size, image)
  const after = sideFractions(next, image)
  return clampCrop(
    {
      x: crop.x + (before.w - after.w) / 2,
      y: crop.y + (before.h - after.h) / 2,
      size: next,
    },
    image,
  )
}

/** Where the whole picture is drawn, from the mask's own top-left corner, for a mask `mask` px wide. */
export function pictureBox(
  crop: GroupImageCrop,
  image: ImageDimensions,
  mask: number,
): {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
} {
  const side = sideFractions(crop.size, image)
  const width = mask / side.w
  const height = mask / side.h
  return { left: -crop.x * width, top: -crop.y * height, width, height }
}

/** Where a gesture stood when its fingers last changed. */
export interface GestureStart {
  readonly crop: GroupImageCrop
  readonly fingers: readonly Point[]
}

function middle(fingers: readonly Point[]): Point {
  const sum = fingers.reduce((a, p) => ({ x: a.x + p.x, y: a.y + p.y }), { x: 0, y: 0 })
  return { x: sum.x / fingers.length, y: sum.y / fingers.length }
}
function spread(fingers: readonly Point[]): number {
  const [a, b] = fingers
  return a === undefined || b === undefined ? 0 : Math.hypot(a.x - b.x, a.y - b.y)
}

/** The crop after the fingers moved: one drags the picture, two also grow it by how far they went apart. */
export function gestureCrop(
  start: GestureStart,
  fingers: readonly Point[],
  image: ImageDimensions,
  mask: number,
): GroupImageCrop {
  if (fingers.length === 0 || fingers.length !== start.fingers.length) return start.crop
  const was = spread(start.fingers)
  const is = spread(fingers)
  const sized =
    was === 0 || is === 0 ? start.crop : resizeCrop(start.crop, (start.crop.size * was) / is, image)
  const box = pictureBox(sized, image, mask)
  const from = middle(start.fingers)
  const to = middle(fingers)
  return clampCrop(
    {
      ...sized,
      x: sized.x - (to.x - from.x) / box.width,
      y: sized.y - (to.y - from.y) / box.height,
    },
    image,
  )
}

/** The slider: 0 shows the whole shorter side, 1 is the closest; each step enlarges by the same factor. */
export const zoomOf = (size: number): number => Math.log(size) / Math.log(MIN_CROP_SIZE)
export const sizeOfZoom = (zoom: number): number => MIN_CROP_SIZE ** between(0, zoom, 1)
