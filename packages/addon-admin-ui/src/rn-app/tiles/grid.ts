/** The cells of the phone's grid: four columns, rows of one height, as the approved drawings. */
import type { GridSize } from '../../dashboards/model/layout'

export const GRID_COLUMNS = 4
export const GRID_GAP = 10
const GRID_ROW = 82
/** Past this the words are cut before the grid grows any more. */
const MAX_ROW_SCALE = 2

/** A row grows with the person's text size, so large words do not run over what is under them. */
export const rowHeight = (fontScale: number): number =>
  Math.round(GRID_ROW * Math.min(MAX_ROW_SCALE, Math.max(1, fontScale)))

export const tileHeight = ({ h }: GridSize, fontScale: number): number =>
  h * rowHeight(fontScale) + (h - 1) * GRID_GAP

export const tileWidth = ({ w }: GridSize, gridWidth: number): number => {
  const cell = (gridWidth - (GRID_COLUMNS - 1) * GRID_GAP) / GRID_COLUMNS
  return w * cell + (w - 1) * GRID_GAP
}
