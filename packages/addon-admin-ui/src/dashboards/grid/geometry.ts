/**
 * Where the cells of a layout are drawn. Every horizontal measure is a share of the canvas width plus
 * pixels, so a layout is drawn without measuring the page; vertical ones are plain pixels.
 *
 * A section is taller than its rows (header, padding), so its top is not a multiple of a row: it
 * starts under the lowest section above it, which is where the packed layout has it.
 */
import type { SectionPos } from '@dominevo/types/client'
import { sectionItem } from '../model/derive'
import { type GridPoint, type GridRect, type GridSize, readingOrder } from '../model/layout'

export const ROW_PX = 94
export const GAP_PX = 10
export const HEADER_PX = 34
const HEADER_GAP_PX = 8
const SECTION_GAP_PX = 18
/** Room for the outline of a section, only there while editing. */
const EDIT_PAD_PX = 7

const ROW_STEP_PX = ROW_PX + GAP_PX

/** `share` of the canvas width, from 0 to 1, plus `px`. */
export interface Span {
  readonly share: number
  readonly px: number
}

export interface Box {
  readonly left: Span
  readonly width: Span
  readonly top: number
  readonly height: number
}

export interface SectionBox extends Box {
  /** The box its widgets are placed in: under the header, inside the padding. */
  readonly content: Box
}

export interface PxRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export const toPx = (span: Span, canvasWidth: number): number => span.share * canvasWidth + span.px

// i18n-ignore: a CSS length, not display text
export const toCss = (span: Span): string => `calc(${span.share * 100}% + ${span.px}px)`

export const toPxRect = (box: Box, canvasWidth: number): PxRect => ({
  left: toPx(box.left, canvasWidth),
  top: box.top,
  width: toPx(box.width, canvasWidth),
  height: box.height,
})

/** `cells` columns out of `columns`, each followed by its gap. */
const columnSpan = (within: Span, cells: number, columns: number, gap: number): Span => ({
  share: (within.share * cells) / columns,
  px: ((within.px + gap) * cells) / columns,
})

const add = (a: Span, b: Span): Span => ({ share: a.share + b.share, px: a.px + b.px })
const grow = (span: Span, px: number): Span => ({ share: span.share, px: span.px + px })

const CANVAS: Span = { share: 1, px: 0 }

/** Rows a section is drawn with at least, by its id: room to drop something under its widgets. */
export type MinRows = ReadonlyMap<string, number>

const NO_MIN_ROWS: MinRows = new Map()

export const rowsPx = (rows: number): number => rows * ROW_STEP_PX - GAP_PX

/** The fewest rows a cell this tall takes. */
export const rowsOfHeight = (px: number): number =>
  Math.max(1, Math.ceil((px + GAP_PX) / ROW_STEP_PX))

interface SectionDrawing {
  readonly columns: number
  readonly editing: boolean
  readonly minRows: MinRows
}

function sectionBox(pos: SectionPos, top: number, drawing: SectionDrawing): SectionBox {
  const { columns, editing, minRows } = drawing
  const pad = editing ? EDIT_PAD_PX : 0
  const above = pad + HEADER_PX + HEADER_GAP_PX
  const rows = rowsPx(Math.max(sectionItem(pos).h, minRows.get(pos.id) ?? 0))
  const left = columnSpan(CANVAS, pos.x, columns, SECTION_GAP_PX)
  const width = grow(columnSpan(CANVAS, pos.w, columns, SECTION_GAP_PX), -SECTION_GAP_PX)
  return {
    left,
    width,
    top,
    height: above + rows + pad,
    content: {
      left: grow(left, pad),
      width: grow(width, -2 * pad),
      top: top + above,
      height: rows,
    },
  }
}

/** A cell of a section of four columns: the ones of wider sections are as wide, give or take a gap. */
export function cellWidth(canvasWidth: number, columns: number): number {
  const across = 4
  const section = ((canvasWidth + SECTION_GAP_PX) * across) / columns - SECTION_GAP_PX
  return (section - 2 * EDIT_PAD_PX - (across - 1) * GAP_PX) / across
}

export type SectionBoxes = ReadonlyMap<string, SectionBox>

/** The boxes of packed sections. `columns` are the ones of the page. */
export function sectionBoxes(
  sections: readonly SectionPos[],
  columns: number,
  editing: boolean,
  minRows: MinRows = NO_MIN_ROWS,
): SectionBoxes {
  const boxes = new Map<string, SectionBox>()
  const placed: SectionPos[] = []
  for (const pos of sections.toSorted(readingOrder)) {
    const above = placed.filter((other) => other.x < pos.x + pos.w && pos.x < other.x + other.w)
    const top = above.reduce((lowest, { id }) => {
      const box = boxes.get(id)
      return box ? Math.max(lowest, box.top + box.height + SECTION_GAP_PX) : lowest
    }, 0)
    boxes.set(pos.id, sectionBox(pos, top, { columns, editing, minRows }))
    placed.push(pos)
  }
  return boxes
}

/** The box of a widget at `rect` in a section of `columns` columns, in the coordinates of the canvas. */
export function widgetBox(section: SectionBox, rect: GridRect, columns: number): Box {
  const { left, width, top } = section.content
  return {
    left: add(left, columnSpan(width, rect.x, columns, GAP_PX)),
    width: grow(columnSpan(width, rect.w, columns, GAP_PX), -GAP_PX),
    top: top + rect.y * ROW_STEP_PX,
    height: rowsPx(rect.h),
  }
}

export const canvasHeight = (boxes: SectionBoxes): number =>
  [...boxes.values()].reduce((bottom, box) => Math.max(bottom, box.top + box.height), 0)

/** The cells of `rect`, a widget drawn anywhere on the canvas, in the section `section`. Not rounded. */
export function widgetCells(
  section: SectionBox,
  rect: PxRect,
  columns: number,
  canvasWidth: number,
): GridRect {
  const content = toPxRect(section.content, canvasWidth)
  const step = (content.width + GAP_PX) / columns
  return {
    x: (rect.left - content.left) / step,
    y: (rect.top - content.top) / ROW_STEP_PX,
    w: (rect.width + GAP_PX) / step,
    h: (rect.height + GAP_PX) / ROW_STEP_PX,
  }
}

/** A widget of `size` held under the pointer at `at`, before it is in any section. */
export function newWidgetRect(
  size: GridSize,
  at: GridPoint,
  columns: number,
  canvasWidth: number,
): PxRect {
  const width = Math.min(size.w, columns) * ((canvasWidth + GAP_PX) / columns) - GAP_PX
  return { left: at.x - width / 2, top: at.y - ROW_PX / 2, width, height: rowsPx(size.h) }
}

/** The page column at `left` and how many of them `width` takes. Not rounded. */
export function pageColumns(
  left: number,
  width: number,
  columns: number,
  canvasWidth: number,
): Pick<GridRect, 'x' | 'w'> {
  const step = (canvasWidth + SECTION_GAP_PX) / columns
  return { x: left / step, w: (width + SECTION_GAP_PX) / step }
}

/**
 * The page row at `top`, for a section spanning `x` to `x + w`: read off the sections drawn in those
 * columns, since a row is not equally tall in all of them.
 */
export function pageRow(
  sections: readonly SectionPos[],
  boxes: SectionBoxes,
  span: Pick<GridRect, 'x' | 'w'>,
  top: number,
): number {
  let row = 0
  for (const pos of sections.toSorted(readingOrder)) {
    const box = boxes.get(pos.id)
    if (!box || pos.x >= span.x + span.w || span.x >= pos.x + pos.w) continue
    if (top < box.top) return row
    const into = Math.min(1, (top - box.top) / box.height)
    row = pos.y + into * sectionItem(pos).h
  }
  return row
}

/** The section nearest to the height `y` of the canvas; the first of `order` among those level. */
export function sectionNearest(
  boxes: SectionBoxes,
  order: readonly SectionPos[],
  y: number,
): string | null {
  const away = ({ top, height }: Box): number => Math.max(top - y, y - (top + height), 0)
  const near = order.flatMap(({ id }) => {
    const box = boxes.get(id)
    return box ? [{ id, distance: away(box) }] : []
  })
  const least = Math.min(...near.map(({ distance }) => distance))
  return near.find(({ distance }) => distance === least)?.id ?? null
}
