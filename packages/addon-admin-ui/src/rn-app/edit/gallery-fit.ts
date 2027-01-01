/**
 * How the styles of a tile are laid side by side so that all of them are seen at once: every tile at
 * the proportions of the page, in rows that wrap, the whole made smaller until it is no higher than
 * the room it has. Smaller tiles leave more of them in a row, so the rows are worked out again at
 * each scale. Pure.
 */
import type { GridSize } from '../../dashboards/model/layout'
import type { CellSteps } from '../page/place'
import { GRID_GAP } from '../tiles/grid'

/** Under this the words of a tile are no longer read. */
export const GALLERY_MIN_SCALE = 0.5
const SCALE_STEP = 0.05

export interface GalleryRoom {
  /** The width the gallery has, in points. */
  readonly width: number
  /** The height it may take; the smallest scale is kept when even that is higher. */
  readonly height: number
}

export interface GalleryFit {
  /** What the tiles are drawn at: 1 is the page's own size. */
  readonly scale: number
  /** The width the tiles wrap in before they are made smaller. */
  readonly innerWidth: number
  /** The height of the rows before they are made smaller. */
  readonly innerHeight: number
}

/** The height of tiles that wrap in a width, as a row of a flex box does it. */
function wrappedHeight(sizes: readonly GridSize[], steps: CellSteps, width: number): number {
  let used = 0
  let rowHeight = 0
  let height = 0
  for (const { w, h } of sizes) {
    const tileWidth = w * steps.step - GRID_GAP
    const tileHeight = h * steps.row - GRID_GAP
    const next = used === 0 ? tileWidth : used + GRID_GAP + tileWidth
    // A tile wider than the row still takes a row of its own.
    if (used > 0 && next > width + 0.5) {
      height += rowHeight + GRID_GAP
      used = tileWidth
      rowHeight = tileHeight
    } else {
      used = next
      rowHeight = Math.max(rowHeight, tileHeight)
    }
  }
  return height + rowHeight
}

export function fitGallery(
  sizes: readonly GridSize[],
  steps: CellSteps,
  room: GalleryRoom,
): GalleryFit {
  const widest = Math.max(1, ...sizes.map(({ w }) => w * steps.step - GRID_GAP))
  // The widest tile is never cut: the gallery is narrower than the page by the sheet's own edges.
  const first = Math.min(1, room.width / widest)
  let scale = first
  for (;;) {
    const innerWidth = room.width / scale
    const innerHeight = wrappedHeight(sizes, steps, innerWidth)
    const next = scale - SCALE_STEP
    if (innerHeight * scale <= room.height || next < GALLERY_MIN_SCALE) {
      return { scale, innerWidth, innerHeight }
    }
    scale = next
  }
}
