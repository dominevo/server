/**
 * What a gesture asks of the layout, and what the layout becomes. The preview of a drag is the answer
 * of the very functions the page is edited with, so nothing moves again when the edit is stored.
 */
import {
  DASHBOARD_BOUNDS,
  DASHBOARD_COLUMNS,
  type DashboardBreakpoint,
  type DashboardPage,
  type DashboardWidget,
  type GridItem,
  type SectionPos,
} from '@dominevo/types/client'
import { atItems, layoutFor, sectionItem } from '../model/derive'
import {
  insertWidget,
  moveSection,
  moveWidget,
  resizeSection,
  resizeWidget,
} from '../model/edit-layout'
import {
  bottomOf,
  type GridPoint,
  type GridRect,
  type GridSize,
  pack,
  readingOrder,
  type WidthLimits,
} from '../model/layout'
import { nearestSize, nextSize, sameSize } from '../model/size-scale'
import {
  type MinRows,
  newWidgetRect,
  type PxRect,
  pageColumns,
  pageRow,
  type SectionBox,
  type SectionBoxes,
  sectionBoxes,
  toPxRect,
  widgetBox,
  widgetCells,
} from './geometry'

export type GridEdit =
  | {
      readonly kind: 'move-widget'
      readonly id: string
      readonly sectionId: string
      readonly rect: GridRect
    }
  | { readonly kind: 'resize-widget'; readonly id: string; readonly rect: GridRect }
  | { readonly kind: 'move-section'; readonly id: string; readonly rect: GridRect }
  | { readonly kind: 'resize-section'; readonly id: string; readonly rect: GridRect }

  /** `sectionId` is null on a page without sections. */
  | {
      readonly kind: 'add-widget'
      readonly sectionId: string | null
      readonly rect: GridRect
    }

export type WidthsOf = (widgetId: string) => WidthLimits | undefined
/** None while they are not known: the widget keeps the size it has. */
export type SizesOf = (widgetId: string) => readonly GridSize[] | undefined

export interface GridLayout {
  readonly sections: readonly SectionPos[]
  readonly breakpoint: DashboardBreakpoint
  readonly minRows?: MinRows
  /** How wide a widget may be made; without an answer, any width. */
  readonly widthsOf?: WidthsOf
  /** The only sizes a widget may be made; without an answer, any size. */
  readonly sizesOf?: SizesOf
}

/** What the grid calls a widget that is being dragged in, until the page has it. */
export const NEW_WIDGET_ID = 'newwidget'

const previewWidget = (id: string): DashboardWidget => ({
  id,
  source: 'core',
  widgetId: 'device-tile',
  devices: [],
  config: {},
})

/** While editing, `sections` of `layout`, or another arrangement of them. */
const editBoxes = (
  { sections, breakpoint, minRows }: GridLayout,
  arranged: readonly SectionPos[] = sections,
): SectionBoxes => sectionBoxes(arranged, DASHBOARD_COLUMNS[breakpoint], true, minRows)

/** A page that holds only the layout: what is in the widgets does not matter to where they go. */
const pageOf = ({ sections, breakpoint }: GridLayout): DashboardPage => ({
  id: 'gridpreview',
  title: '',
  sections: sections.map((pos) => ({
    id: pos.id,
    title: '',
    widgets: pos.widgets.map(({ id }) => previewWidget(id)),
  })),
  layouts: { [breakpoint]: { sections: [...sections] } },
})

function editPage(page: DashboardPage, breakpoint: DashboardBreakpoint, edit: GridEdit) {
  switch (edit.kind) {
    case 'move-widget':
      return moveWidget(page, breakpoint, edit.id, edit.sectionId, edit.rect)
    case 'resize-widget':
      return resizeWidget(page, breakpoint, edit.id, edit.rect)
    case 'move-section':
      return moveSection(page, breakpoint, edit.id, edit.rect)
    case 'resize-section':
      return resizeSection(page, breakpoint, edit.id, edit.rect)
    case 'add-widget': {
      if (edit.sectionId === null) return page
      const { sectionId, rect } = edit
      const place = { sectionId, size: rect, to: rect }
      return insertWidget(page, breakpoint, previewWidget(NEW_WIDGET_ID), place)
    }
  }
}

export function afterEdit(layout: GridLayout, edit: GridEdit): readonly SectionPos[] {
  const page = editPage(pageOf(layout), layout.breakpoint, edit)
  return layoutFor(page, layout.breakpoint).layout.sections
}

const placesOf = (sections: readonly SectionPos[]): string =>
  JSON.stringify(
    sections
      .map(({ id, x, y, w, widgets }) => [
        id,
        x,
        y,
        w,
        widgets.map((item) => [item.id, item.x, item.y, item.w, item.h]).toSorted(),
      ])
      .toSorted(),
  )

/** Whether both draw the same page; the order they list things in does not matter. */
export const samePlaces = (a: readonly SectionPos[], b: readonly SectionPos[]): boolean =>
  a === b || placesOf(a) === placesOf(b)

export type Corner = 'nw' | 'ne' | 'sw' | 'se'

export const isWest = (corner: Corner): boolean => corner === 'nw' || corner === 'sw'
export const isNorth = (corner: Corner): boolean => corner === 'nw' || corner === 'ne'

/** An item of the page, or a corner of it. */
export interface ItemGrab {
  readonly target: 'widget' | 'section'
  readonly id: string
  readonly corner?: Corner
}

/** A widget the page does not have yet, taken from outside the canvas. */
export interface NewWidgetGrab {
  readonly target: 'new'
  readonly id: typeof NEW_WIDGET_ID
  /** What the one that offers it knows it by. */
  readonly offer: string
  readonly label: string
  readonly size: GridSize
  readonly corner?: undefined
}

/** What the pointer holds. */
export type Grab = ItemGrab | NewWidgetGrab

/** A pointer that went from `from` to `at`, in pixels of the canvas. */
export interface Pull {
  readonly grab: Grab
  readonly from: GridPoint
  readonly at: GridPoint
  readonly canvasWidth: number
}

export interface PlacedWidget {
  readonly section: SectionPos
  readonly item: GridItem
}

export function findWidget(sections: readonly SectionPos[], id: string): PlacedWidget | undefined {
  for (const section of sections) {
    const item = section.widgets.find((other) => other.id === id)
    if (item) return { section, item }
  }
  return undefined
}

const MIN_PX = 40

/** `rect` with the corner that is held moved by `dx`, `dy`; the opposite corner stays. */
export function pullCorner(rect: PxRect, corner: Corner, dx: number, dy: number): PxRect {
  const right = rect.left + rect.width
  const bottom = rect.top + rect.height
  const west = isWest(corner)
  const north = isNorth(corner)
  const left = west ? Math.min(rect.left + dx, right - MIN_PX) : rect.left
  const top = north ? Math.min(rect.top + dy, bottom - MIN_PX) : rect.top
  return {
    left,
    top,
    width: west ? right - left : Math.max(MIN_PX, rect.width + dx),
    height: north ? bottom - top : Math.max(MIN_PX, rect.height + dy),
  }
}

/** Whole cells: the edges are rounded, not the size, so the edge that is not held stays. */
function wholeCells({ x, y, w, h }: GridRect): GridRect {
  const left = Math.round(x)
  const top = Math.round(y)
  return {
    x: left,
    y: top,
    w: Math.max(1, Math.round(x + w) - left),
    h: Math.max(1, Math.round(y + h) - top),
  }
}

const contains = (box: SectionBox, at: GridPoint, canvasWidth: number): boolean => {
  const { left, top, width, height } = toPxRect(box, canvasWidth)
  return at.x >= left && at.x <= left + width && at.y >= top && at.y <= top + height
}

/** The page without the widget that is held: the ones left close up, and so do the sections. */
function lifted(
  { sections }: GridLayout,
  widgetId: string,
  columns: number,
): readonly SectionPos[] {
  const left = sections.map((pos) => {
    const others = pos.widgets.filter(({ id }) => id !== widgetId)
    return others.length === pos.widgets.length
      ? pos
      : { ...pos, widgets: [...pack(others, pos.w)] }
  })
  return atItems(left, pack(left.map(sectionItem), columns))
}

/**
 * The section a widget is over is judged on the page without it. The row a section gains for the
 * widget would keep the pointer inside, and the next section could never be reached. Its own section
 * is judged as it was, so a widget alone in the last row is not thrown out when picked up; the others
 * are too where the page without the widget has nothing, since a fast pointer lands on what it saw.
 */
function moveWidgetEdit(
  layout: GridLayout,
  pull: Pull,
  before: GridEdit | null,
): GridEdit | undefined {
  const placed = findWidget(layout.sections, pull.grab.id)
  const ghost = ghostRect(layout, pull)
  if (!placed || !ghost) return undefined
  const { item, section: home } = placed
  const columns = DASHBOARD_COLUMNS[layout.breakpoint]
  const sections = lifted(layout, item.id, columns)
  const boxes = editBoxes(layout, sections)
  const seen = editBoxes(layout)
  const isOver = (box: SectionBox | undefined): boolean =>
    box !== undefined && contains(box, pull.at, pull.canvasWidth)

  const currentId = before?.kind === 'move-widget' ? before.sectionId : home.id
  const stays = isOver((currentId === home.id ? seen : boxes).get(currentId))
  const next = stays
    ? undefined
    : (sections.find(({ id }) => isOver(boxes.get(id))) ??
      sections.find(({ id }) => isOver(seen.get(id))))
  const target = next ?? sections.find(({ id }) => id === currentId)
  const box = target && boxes.get(target.id)
  if (!target || !box) return undefined
  const cells = widgetCells(box, ghost, target.w, pull.canvasWidth)
  const x = Math.max(0, Math.min(target.w - Math.min(item.w, target.w), Math.round(cells.x)))
  const y = Math.max(0, Math.round(cells.y))
  const rect = { x, y, w: item.w, h: item.h }
  return { kind: 'move-widget', id: item.id, sectionId: target.id, rect }
}

/**
 * Where what is held is drawn: under the pointer, not on the cells. A new widget is as wide as it
 * will be where `edit` puts it: a section narrower than the widget is filled, not covered.
 */
export function ghostRect(
  layout: GridLayout,
  pull: Pull,
  edit?: GridEdit | null,
): PxRect | undefined {
  const { grab, from, at, canvasWidth } = pull
  if (grab.target === 'new') {
    const size = edit?.kind === 'add-widget' ? edit.rect : grab.size
    return newWidgetRect(size, at, DASHBOARD_COLUMNS[layout.breakpoint], canvasWidth)
  }
  const rect = heldRect(layout, grab, canvasWidth)
  if (!rect) return undefined
  const dx = at.x - from.x
  const dy = at.y - from.y
  if (grab.corner) return pullCorner(rect, grab.corner, dx, dy)
  return { ...rect, left: rect.left + dx, top: rect.top + dy }
}

function heldRect(layout: GridLayout, grab: ItemGrab, canvasWidth: number): PxRect | undefined {
  const boxes = editBoxes(layout)
  if (grab.target === 'section') {
    const box = boxes.get(grab.id)
    return box && toPxRect(box, canvasWidth)
  }
  const placed = findWidget(layout.sections, grab.id)
  const box = placed && boxes.get(placed.section.id)
  if (!placed || !box) return undefined
  return toPxRect(widgetBox(box, placed.item, placed.section.w), canvasWidth)
}

/** Nothing outside the sections: letting go there adds nothing. */
function newWidgetEdit(
  layout: GridLayout,
  pull: Pull,
  { size }: NewWidgetGrab,
  before: GridEdit | null,
): GridEdit | undefined {
  const { at, canvasWidth } = pull
  if (layout.sections.length === 0) {
    const inside = at.x >= 0 && at.x <= canvasWidth && at.y >= 0
    return inside
      ? { kind: 'add-widget', sectionId: null, rect: { x: 0, y: 0, ...size } }
      : undefined
  }
  const grown = editBoxes(layout, before ? afterEdit(layout, before) : layout.sections)
  const boxes = editBoxes(layout)
  const isOver = (box: SectionBox | undefined): boolean =>
    box !== undefined && contains(box, at, canvasWidth)
  const target =
    layout.sections.find(({ id }) => isOver(boxes.get(id))) ??
    // The rows its section gained for it count too, where nothing else is.
    layout.sections.find(
      ({ id }) => before?.kind === 'add-widget' && before.sectionId === id && isOver(grown.get(id)),
    )
  const box = target && boxes.get(target.id)
  const ghost = ghostRect(layout, pull)
  if (!target || !box || !ghost) return undefined
  const w = Math.min(size.w, target.w)
  const cells = widgetCells(box, ghost, target.w, canvasWidth)
  const x = Math.max(0, Math.min(target.w - w, Math.round(cells.x)))
  const y = Math.max(0, Math.round(cells.y))
  return { kind: 'add-widget', sectionId: target.id, rect: { x, y, w, h: size.h } }
}

/**
 * `rect` inside the widths the widget accepts; the side that did not move stays. A section narrower
 * than the least it accepts is filled, and a width of before that is out of them is not made worse.
 */
function withinWidths(
  { widthsOf }: GridLayout,
  { item, section }: PlacedWidget,
  rect: GridRect,
): GridRect {
  const limits = widthsOf?.(item.id)
  if (!limits) return rect
  const min = Math.min(limits.min, section.w, item.w)
  const max = Math.max(limits.max, item.w)
  const w = Math.max(min, Math.min(max, rect.w))
  return { ...rect, w, x: rect.x === item.x ? rect.x : rect.x + rect.w - w }
}

/** The cells a widget can grow into from the corner that is held; the opposite one stays. */
export const roomFrom = ({ item, section }: PlacedWidget, corner: Corner): GridSize => ({
  w: isWest(corner) ? item.x + item.w : section.w - item.x,
  h: isNorth(corner) ? item.y + item.h : DASHBOARD_BOUNDS.itemRows,
})

/** `item` made `size` by the corner that is held. */
export const sizedFrom = (item: GridRect, corner: Corner, { w, h }: GridSize): GridRect => ({
  x: isWest(corner) ? item.x + item.w - w : item.x,
  y: isNorth(corner) ? item.y + item.h - h : item.y,
  w,
  h,
})

/** The size it has stays one of them until another is nearer, also when it is no size of its own. */
const withOwnSize = (sizes: readonly GridSize[], item: GridItem): readonly GridSize[] =>
  sizes.some((one) => sameSize(one, item)) ? sizes : [...sizes, { w: item.w, h: item.h }]

function resizeWidgetEdit(layout: GridLayout, pull: Pull): GridEdit | undefined {
  const { id, corner } = pull.grab
  const placed = findWidget(layout.sections, id)
  const ghost = ghostRect(layout, pull)
  if (!placed || !ghost || !corner) return undefined
  const boxes = editBoxes(layout)
  const box = boxes.get(placed.section.id)
  if (!box) return undefined
  const cells = widgetCells(box, ghost, placed.section.w, pull.canvasWidth)
  const sizes = layout.sizesOf?.(id)
  if (sizes) {
    const { item } = placed
    const size = nearestSize(withOwnSize(sizes, item), cells, roomFrom(placed, corner))
    return size ? { kind: 'resize-widget', id, rect: sizedFrom(item, corner, size) } : undefined
  }
  const rect = wholeCells(cells)
  return { kind: 'resize-widget', id, rect: withinWidths(layout, placed, rect) }
}

function sectionEdit(layout: GridLayout, pull: Pull): GridEdit | undefined {
  const { id, corner } = pull.grab
  const { sections, breakpoint } = layout
  const pos = sections.find((other) => other.id === id)
  const ghost = ghostRect(layout, pull)
  if (!pos || !ghost) return undefined
  const columns = DASHBOARD_COLUMNS[breakpoint]
  const { h } = sectionItem(pos)
  const across = pageColumns(ghost.left, ghost.width, columns, pull.canvasWidth)
  if (corner) {
    const { x, w } = wholeCells({ ...across, y: pos.y, h })
    return { kind: 'resize-section', id, rect: { x, y: pos.y, w, h } }
  }
  const x = Math.max(0, Math.min(columns - pos.w, Math.round(across.x)))
  const boxes = editBoxes(layout)
  const y = Math.round(pageRow(sections, boxes, { x, w: pos.w }, ghost.top))
  return { kind: 'move-section', id, rect: { x, y, w: pos.w, h } }
}

/** The edit a pointer asks for. `before` is the one it asked for a moment ago, in the same gesture. */
export function editOf(
  layout: GridLayout,
  pull: Pull,
  before: GridEdit | null,
): GridEdit | undefined {
  const { grab } = pull
  if (grab.target === 'new') return newWidgetEdit(layout, pull, grab, before)
  if (grab.target === 'section') return sectionEdit(layout, pull)
  return grab.corner ? resizeWidgetEdit(layout, pull) : moveWidgetEdit(layout, pull, before)
}

export type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

const ARROWS: Readonly<Record<Arrow, GridPoint>> = {
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
}

export const isArrow = (key: string): key is Arrow => Object.hasOwn(ARROWS, key)

/** The first of `edits` that changes the page: one row down may not be enough to pass a tall item. */
const firstChange = (layout: GridLayout, edits: readonly GridEdit[]): GridEdit | undefined =>
  edits.find((edit) => !samePlaces(layout.sections, afterEdit(layout, edit)))

/** Every place from `from` to the end of the page, one step at a time; one step when going sideways. */
function steps(from: GridRect, by: GridPoint, rows: number): readonly GridRect[] {
  const count = by.y === 0 ? 1 : by.y < 0 ? from.y : rows
  return Array.from({ length: count }, (_, i) => ({
    x: from.x + by.x,
    y: from.y + by.y * (i + 1),
    w: from.w,
    h: from.h,
  }))
}

function widgetArrow(layout: GridLayout, id: string, by: GridPoint): GridEdit | undefined {
  const placed = findWidget(layout.sections, id)
  if (!placed) return undefined
  const { item, section } = placed
  const moveTo = (sectionId: string, rect: GridRect): GridEdit => ({
    kind: 'move-widget',
    id,
    sectionId,
    rect,
  })
  const inside = steps(item, by, bottomOf(section.widgets)).map((to) => moveTo(section.id, to))
  const order = layout.sections.toSorted(readingOrder)
  const beside = by.y === 0 ? undefined : order[order.indexOf(section) + by.y]
  // Past the first or the last row the widget goes on to the next section.
  const y = beside && by.y < 0 ? bottomOf(beside.widgets) : 0
  const outside = beside ? [moveTo(beside.id, { x: item.x, y, w: item.w, h: item.h })] : []
  return firstChange(layout, [...inside, ...outside])
}

/**
 * The next size of a widget that has only some. It grows to the right and down like any other, and
 * to the left where there is no room on the right: most of its sizes are far apart.
 */
function sizeArrow(
  placed: PlacedWidget,
  sizes: readonly GridSize[],
  by: GridPoint,
): GridEdit | undefined {
  const { item } = placed
  const step = { w: Math.sign(by.x), h: Math.sign(by.y) }
  for (const corner of ['se', 'sw'] as const) {
    const size = nextSize(sizes, item, step, roomFrom(placed, corner))
    if (size) return { kind: 'resize-widget', id: item.id, rect: sizedFrom(item, corner, size) }
  }
  return undefined
}

/** The edit an arrow key asks for; `resize` moves the bottom right corner. */
export function arrowEdit(
  layout: GridLayout,
  { target, id }: ItemGrab,
  key: Arrow,
  resize: boolean,
): GridEdit | undefined {
  const by = ARROWS[key]
  const pos = layout.sections.find((other) => other.id === id)
  if (target === 'section') {
    if (!pos) return undefined
    const item = sectionItem(pos)
    const rows = bottomOf(layout.sections.map(sectionItem))
    return firstChange(
      layout,
      resize
        ? [
            {
              kind: 'resize-section',
              id,
              rect: { x: item.x, y: item.y, w: item.w + by.x, h: item.h },
            },
          ]
        : steps(item, by, rows).map((rect) => ({ kind: 'move-section', id, rect })),
    )
  }
  if (!resize) return widgetArrow(layout, id, by)
  const placed = findWidget(layout.sections, id)
  if (!placed) return undefined
  const { item } = placed
  const sizes = layout.sizesOf?.(id)
  if (sizes) return sizeArrow(placed, sizes, by)
  const pulled = { x: item.x, y: item.y, w: item.w + by.x, h: item.h + by.y }
  const rect = withinWidths(layout, placed, pulled)
  return firstChange(layout, [{ kind: 'resize-widget', id, rect }])
}
