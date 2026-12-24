/**
 * media-grid — how many poster columns a width holds, and how wide each tile is
 * so the row spans the gutters exactly (no ragged right edge).
 */
export const GRID_MIN_TILE = 110
export const GRID_GAP = 12

export interface GridLayout {
  readonly columns: number
  readonly tileWidth: number
}

/** The narrowest tile of a list on a wide window, where a poster is looked at from further away. */
export const GRID_MIN_TILE_WIDE = 150

export function gridLayout(
  width: number,
  gutter: number,
  minTile: number = GRID_MIN_TILE,
): GridLayout {
  const inner = Math.max(0, width - gutter * 2)
  const columns = Math.max(2, Math.floor((inner + GRID_GAP) / (minTile + GRID_GAP)))
  const tileWidth = Math.floor((inner - GRID_GAP * (columns - 1)) / columns)
  return { columns, tileWidth }
}
