/**
 * Where each section and widget of a layout lands on the screen, in points. The layout's own rules
 * give the cells; here they become a place, with the room a section's title takes. Pure.
 */
import type { PageLayout } from '@dominevo/types/client'
import { bottomOf, type GridSize, readingOrder } from '../../dashboards/model/layout'
import { GRID_GAP, rowHeight, tileHeight } from '../tiles/grid'

const TITLE_HEIGHT = 24
const SECTION_GAP = 16
/** Past this a title is cut before it grows any more, as a tile's words are. */
export const TITLE_SCALE = 2

export interface PlacedWidget extends GridSize {
  readonly id: string
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export interface PlacedSection {
  readonly id: string
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly titleHeight: number
  /** Where the row under its widgets begins, inside the section; absent when it has none. */
  readonly tailTop?: number
  /** In reading order, placed inside the section. */
  readonly widgets: readonly PlacedWidget[]
}

export interface Placed {
  readonly height: number
  readonly sections: readonly PlacedSection[]
}

export interface Screen {
  readonly columns: number
  /** Of the grid, in points. */
  readonly width: number
  readonly fontScale: number
  readonly titled: (sectionId: string) => boolean
  /** While the page is arranged: one more row under each section, for what adds to it. */
  readonly tail?: boolean
}

/** How far one cell is from the next, in points: across and down. */
export interface CellSteps {
  readonly step: number
  readonly row: number
}

export function cellSteps({ columns, width, fontScale }: Screen): CellSteps {
  const cell = (width - (columns - 1) * GRID_GAP) / columns
  return { step: cell + GRID_GAP, row: rowHeight(fontScale) + GRID_GAP }
}

export function placePage(layout: PageLayout, screen: Screen): Placed {
  const { fontScale } = screen
  const { step, row } = cellSteps(screen)
  const span = (cells: number): number => cells * step - GRID_GAP
  const title = Math.round(TITLE_HEIGHT * Math.min(TITLE_SCALE, Math.max(1, fontScale)))
  const sections: (PlacedSection & { readonly x: number; readonly w: number })[] = []
  for (const pos of layout.sections.toSorted(readingOrder)) {
    const titleHeight = screen.titled(pos.id) ? title : 0
    const rows = bottomOf(pos.widgets)
    const filled = titleHeight + Math.max(0, rows * row - GRID_GAP)
    const tailTop = rows === 0 ? titleHeight : filled + GRID_GAP
    const above = sections.filter((one) => pos.x < one.x + one.w && one.x < pos.x + pos.w)
    const top = Math.max(0, ...above.map((one) => one.top + one.height + SECTION_GAP))
    sections.push({
      id: pos.id,
      x: pos.x,
      w: pos.w,
      left: pos.x * step,
      top,
      width: span(pos.w),
      height: screen.tail ? tailTop + row - GRID_GAP : filled,
      titleHeight,
      ...(screen.tail && { tailTop }),
      widgets: pos.widgets.toSorted(readingOrder).map((item) => ({
        id: item.id,
        w: item.w,
        h: item.h,
        left: item.x * step,
        top: titleHeight + item.y * row,
        width: span(item.w),
        height: tileHeight(item, fontScale),
      })),
    })
  }
  const height = Math.max(0, ...sections.map((one) => one.top + one.height))
  return { height, sections }
}
