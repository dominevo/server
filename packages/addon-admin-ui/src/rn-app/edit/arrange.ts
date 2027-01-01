/**
 * What a finger did to a tile of the page, as an edit of the draft: the host's grid says how far it
 * went in points, here that becomes whole cells under the layout's own rules. Pure.
 */
import {
  DASHBOARD_BOUNDS,
  type DashboardBreakpoint,
  type GridItem,
  type PageLayout,
  type SectionPos,
} from '@dominevo/types/client'
import type { DraftEdit } from '../../dashboards/model/draft'
import type { GridSize } from '../../dashboards/model/layout'
import { nearestSize, nextSize, sameSize } from '../../dashboards/model/size-scale'
import type { CellSteps, Placed, PlacedSection, PlacedWidget } from '../page/place'

/** The page as it is drawn for arranging. */
export interface Arranged {
  readonly breakpoint: DashboardBreakpoint
  /** The stored layout of the breakpoint, nothing hidden. */
  readonly layout: PageLayout
  readonly placed: Placed
  readonly steps: CellSteps
}

/** How far the finger went, in points. */
export interface Offset {
  readonly dx: number
  readonly dy: number
}

/** One whole step: -1, 0 or 1 on each axis. */
export interface Step extends Offset {
  readonly kind: 'move' | 'resize'
}

/** A box in points from the top left corner of the grid. */
export interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** The sizes a widget may have; `undefined` = any. */
export type SizesOf = (widgetId: string) => readonly GridSize[] | undefined

interface Found {
  readonly pos: SectionPos
  readonly item: GridItem
  readonly section: PlacedSection
  readonly widget: PlacedWidget
}

function find({ layout, placed }: Arranged, id: string): Found | undefined {
  const pos = layout.sections.find(({ widgets }) => widgets.some((one) => one.id === id))
  const item = pos?.widgets.find((one) => one.id === id)
  const section = placed.sections.find((one) => one.id === pos?.id)
  const widget = section?.widgets.find((one) => one.id === id)
  return pos && item && section && widget ? { pos, item, section, widget } : undefined
}

const clamp = (value: number, least: number, most: number): number =>
  Math.min(Math.max(value, least), Math.max(least, most))

/** Where each widget is drawn, from the top left corner of the grid. */
export function boxesOf(placed: Placed): ReadonlyMap<string, Box> {
  return new Map(
    placed.sections.flatMap((section) =>
      section.widgets.map(
        ({ id, left, top, width, height }) =>
          [id, { left: section.left + left, top: section.top + top, width, height }] as const,
      ),
    ),
  )
}

/** The section the middle of a carried tile is over, else its own. */
function sectionUnder(placed: Placed, own: PlacedSection, x: number, y: number): PlacedSection {
  return (
    placed.sections.find(
      (one) =>
        x >= one.left &&
        x < one.left + one.width &&
        y >= one.top &&
        y < one.top + Math.max(one.height, one.titleHeight + 1),
    ) ?? own
  )
}

/** A tile let go `offset` from where it stood; `null` where that is the cell it has. */
export function dropEdit(arranged: Arranged, id: string, { dx, dy }: Offset): DraftEdit | null {
  const found = find(arranged, id)
  if (!found) return null
  const { placed, layout, steps, breakpoint } = arranged
  const { item, section, widget } = found
  const left = section.left + widget.left + dx
  const top = section.top + widget.top + dy
  const over = sectionUnder(placed, section, left + widget.width / 2, top + widget.height / 2)
  const pos = layout.sections.find((one) => one.id === over.id)
  if (!pos) return null
  const to = {
    x: clamp(Math.round((left - over.left) / steps.step), 0, pos.w - item.w),
    y: Math.max(0, Math.round((top - over.top - over.titleHeight) / steps.row)),
  }
  if (over.id === section.id && to.x === item.x && to.y === item.y) return null
  const target = { kind: 'widget', id, sectionId: over.id } as const
  return { type: 'move', breakpoint, target, to }
}

/** The room a tile has to grow from its own corner. */
const roomOf = ({ pos, item }: Found): GridSize => ({
  w: pos.w - item.x,
  h: DASHBOARD_BOUNDS.itemRows,
})

function resized(arranged: Arranged, found: Found, size: GridSize | null): DraftEdit | null {
  const { item } = found
  if (size === null || sameSize(size, item)) return null
  const rect = { x: item.x, y: item.y, w: size.w, h: size.h }
  const target = { kind: 'widget', id: item.id } as const
  return { type: 'resize', breakpoint: arranged.breakpoint, target, rect }
}

/** The corner let go `offset` from where it stood: the nearest size the widget may have. */
export function stretchEdit(
  arranged: Arranged,
  id: string,
  { dx, dy }: Offset,
  sizesOf: SizesOf,
): DraftEdit | null {
  const found = find(arranged, id)
  if (!found) return null
  const { item } = found
  const room = roomOf(found)
  const wanted = { w: item.w + dx / arranged.steps.step, h: item.h + dy / arranged.steps.row }
  const sizes = sizesOf(id)
  if (sizes !== undefined) {
    // Its own size stays a choice, so a small pull changes nothing.
    return resized(arranged, found, nearestSize([...sizes, item], wanted, room))
  }
  const whole = {
    w: clamp(Math.round(wanted.w), 1, room.w),
    h: clamp(Math.round(wanted.h), 1, room.h),
  }
  return resized(arranged, found, whole)
}

/** One whole step without a drag: a cell further, or the next size to that side. */
export function stepEdit(
  arranged: Arranged,
  id: string,
  { kind, dx, dy }: Step,
  sizesOf: SizesOf,
): DraftEdit | null {
  const found = find(arranged, id)
  if (!found) return null
  const { item, pos } = found
  if (kind === 'move') {
    const to = { x: item.x + dx, y: item.y + dy }
    if (to.x < 0 || to.y < 0 || to.x + item.w > pos.w) return null
    const target = { kind: 'widget', id, sectionId: pos.id } as const
    return { type: 'move', breakpoint: arranged.breakpoint, target, to }
  }
  const room = roomOf(found)
  const sizes = sizesOf(id)
  if (sizes !== undefined) {
    return resized(arranged, found, nextSize(sizes, item, { w: dx, h: dy }, room))
  }
  const next = { w: item.w + dx, h: item.h + dy }
  if (next.w < 1 || next.h < 1 || next.w > room.w || next.h > room.h) return null
  return resized(arranged, found, next)
}

/** Whether a widget has another size to go to: one with a single size gets no corner. */
export function canStretch(arranged: Arranged, id: string, sizesOf: SizesOf): boolean {
  const found = find(arranged, id)
  if (!found) return false
  const sizes = sizesOf(id)
  if (sizes === undefined) return true
  const room = roomOf(found)
  return sizes.some((one) => !sameSize(one, found.item) && one.w <= room.w && one.h <= room.h)
}
