/**
 * Where grid items go. The grid canvas only reports gestures; every position is decided here.
 * All functions return new items, in the order they were given.
 */
import { DASHBOARD_BOUNDS, type GridItem } from '@dominevo/types/client'

export interface GridPoint {
  readonly x: number
  readonly y: number
}

export interface GridSize {
  readonly w: number
  readonly h: number
}

export interface GridRect extends GridPoint, GridSize {}

/** The columns a widget may take, from the fewest to the most. */
export interface WidthLimits {
  readonly min: number
  readonly max: number
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(value, max))

/** A gesture can report fractions, or nothing usable: then the value of before stands. */
const toCell = (value: number, before: number): number =>
  Number.isFinite(value) ? Math.round(value) : before

const shareColumns = (a: GridRect, b: GridRect): boolean => a.x < b.x + b.w && b.x < a.x + a.w

export const overlaps = (a: GridRect, b: GridRect): boolean =>
  shareColumns(a, b) && a.y < b.y + b.h && b.y < a.y + a.h

export const readingOrder = (a: GridPoint, b: GridPoint): number => a.y - b.y || a.x - b.x

export const bottomOf = (items: readonly GridRect[]): number =>
  items.reduce((bottom, item) => Math.max(bottom, item.y + item.h), 0)

function fit(item: GridItem, columns: number): GridItem {
  const w = clamp(item.w, 1, columns)
  const h = clamp(item.h, 1, DASHBOARD_BOUNDS.itemRows)
  return { ...item, w, h, x: clamp(item.x, 0, columns - w), y: Math.max(0, item.y) }
}

function inOrderOf(order: readonly GridItem[], items: readonly GridItem[]): readonly GridItem[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  return order.flatMap((item) => byId.get(item.id) ?? [])
}

/** Fits every item in the columns and pushes down what overlaps; the `held` one keeps its place. */
export function separate(
  items: readonly GridItem[],
  columns: number,
  held?: string,
): readonly GridItem[] {
  const fitted = items.map((item) => fit(item, columns))
  const queue = [
    ...fitted.filter((item) => item.id === held),
    ...fitted.filter((item) => item.id !== held).sort(readingOrder),
  ]
  const placed: GridItem[] = []
  for (const item of queue) {
    let free = item
    let hit = placed.find((other) => overlaps(free, other))
    while (hit) {
      free = { ...free, y: hit.y + hit.h }
      hit = placed.find((other) => overlaps(free, other))
    }
    placed.push(free)
  }
  return inOrderOf(items, placed)
}

/** Raises every item as far as it goes without passing another; the `held` one stays. */
function raise(items: readonly GridItem[], held?: string): readonly GridItem[] {
  const placed = items.filter((item) => item.id === held)
  for (const item of items.filter((other) => other.id !== held).sort(readingOrder)) {
    const above = placed.filter((other) => shareColumns(item, other) && other.y < item.y)
    placed.push({ ...item, y: bottomOf(above) })
  }
  return inOrderOf(items, placed)
}

export function pack(items: readonly GridItem[], columns: number): readonly GridItem[] {
  return raise(separate(items, columns))
}

const replace = (items: readonly GridItem[], next: GridItem): readonly GridItem[] =>
  items.map((item) => (item.id === next.id ? next : item))

/**
 * Where an item dragged down from `from` to `to` goes. Packing would put it straight back above what
 * was below it, so an item covered to at least half of its height is passed: it goes above.
 */
function passedRow(items: readonly GridItem[], from: GridItem, to: GridItem): number {
  const passed = items.filter(
    (other) =>
      other.y >= from.y + from.h &&
      shareColumns(from, other) &&
      shareColumns(to, other) &&
      to.y + to.h >= other.y + other.h / 2,
  )
  return Math.max(to.y, bottomOf(passed))
}

/**
 * What the item lands on goes below it, except what it passed on its way down; then everything packs
 * upwards. Going up needs no such rule: the item lands on what was above it, and that goes below.
 */
export function moveItem(
  items: readonly GridItem[],
  id: string,
  to: GridPoint,
  columns: number,
): readonly GridItem[] {
  const item = items.find((other) => other.id === id)
  if (!item) return items
  const target = fit({ ...item, x: toCell(to.x, item.x), y: toCell(to.y, item.y) }, columns)
  const landed = { ...target, y: passedRow(items, item, target) }
  return raise(separate(replace(items, landed), columns, id))
}

/** Puts in an item that comes from elsewhere. It starts under all the others, so it passes none. */
export function insertItem(
  items: readonly GridItem[],
  item: GridItem,
  to: GridPoint,
  columns: number,
): readonly GridItem[] {
  return moveItem([...items, { ...item, x: 0, y: bottomOf(items) }], item.id, to, columns)
}

/** One axis of a resize: only the edge that moved moves, within `limit` and from 1 to `longest`. */
function resizeSpan(
  from: number,
  length: number,
  toFrom: number,
  toLength: number,
  limit: number,
  longest: number,
): readonly [from: number, length: number] {
  if (toFrom === from) return [from, clamp(toLength, 1, limit - from)]
  const end = from + length
  const start = clamp(toFrom, Math.max(0, end - longest), end - 1)
  return [start, end - start]
}

/**
 * The corner opposite to the dragged one stays still, so the resized item is not packed upwards:
 * shrinking it from the top may leave a gap above it until the next move.
 */
export function resizeItem(
  items: readonly GridItem[],
  id: string,
  rect: GridRect,
  columns: number,
): readonly GridItem[] {
  const item = items.find((other) => other.id === id)
  if (!item) return items
  const to = {
    x: toCell(rect.x, item.x),
    y: toCell(rect.y, item.y),
    w: toCell(rect.w, item.w),
    h: toCell(rect.h, item.h),
  }
  const { itemRows, gridRows } = DASHBOARD_BOUNDS
  const [x, w] = resizeSpan(item.x, item.w, to.x, to.w, columns, columns)
  const [y, h] = resizeSpan(item.y, item.h, to.y, to.h, gridRows, itemRows)
  return raise(separate(replace(items, { ...item, x, y, w, h }), columns, id), id)
}

/** Another size at the place the item has, moved left where that is too wide; the others make room. */
export function refitItem(
  items: readonly GridItem[],
  id: string,
  size: GridSize,
  columns: number,
): readonly GridItem[] {
  const refitted = items.map((item) => (item.id === id ? { ...item, w: size.w, h: size.h } : item))
  return raise(separate(refitted, columns, id), id)
}

/** The first free place in reading order at or after `from`, clamped to the columns. */
function firstFree(
  items: readonly GridRect[],
  size: GridSize,
  columns: number,
  from: GridPoint,
): GridRect {
  const w = clamp(toCell(size.w, 1), 1, columns)
  const h = clamp(toCell(size.h, 1), 1, DASHBOARD_BOUNDS.itemRows)
  // Room only opens where an item ends, so no other row is worth trying however tall the grid is.
  const ends = items.map((item) => item.y + item.h).filter((y) => y > from.y)
  for (const y of [from.y, from.y + 1, ...ends].sort((a, b) => a - b)) {
    for (let x = y === from.y ? from.x : 0; x + w <= columns; x += 1) {
      const rect = { x, y, w, h }
      if (!items.some((item) => overlaps(rect, item))) return rect
    }
  }
  return { x: 0, y: Math.max(from.y + 1, bottomOf(items)), w, h }
}

export function placeNew(items: readonly GridRect[], size: GridSize, columns: number): GridRect {
  return firstFree(items, size, columns, { x: 0, y: 0 })
}

/** Lays items out again in other columns: same reading order, sizes kept, width clamped. */
export function reflow(items: readonly GridItem[], columns: number): readonly GridItem[] {
  const placed: GridItem[] = []
  let from: GridPoint = { x: 0, y: 0 }
  for (const item of [...items].sort(readingOrder)) {
    const rect = firstFree(placed, item, columns, from)
    placed.push({ ...item, ...rect })
    from = rect
  }
  return placed
}

/** Kept in the columns, its height as it is: a section is taller than any widget may be. */
function within(item: GridItem, columns: number): GridItem {
  const w = clamp(item.w, 1, columns)
  return { ...item, w, x: clamp(item.x, 0, columns - w) }
}

/** `item` directly under the ones of `placed` that share its columns. */
const under = (placed: readonly GridItem[], item: GridItem): GridItem => ({
  ...item,
  y: bottomOf(placed.filter((other) => shareColumns(item, other))),
})

/** Packs items upwards in the order they are given: none passes one before it in its columns. */
export function stack(items: readonly GridItem[], columns: number): readonly GridItem[] {
  return items.reduce<readonly GridItem[]>(
    (placed, item) => [...placed, under(placed, within(item, columns))],
    [],
  )
}

/**
 * Lays items out in other columns, packed and read in the order they are given, whatever their
 * heights: each takes the first place that is read after the one before it.
 */
export function flow(items: readonly GridItem[], columns: number): readonly GridItem[] {
  return items.reduce<readonly GridItem[]>((placed, item) => {
    const fitted = within(item, columns)
    const last = placed.at(-1)
    const [first] = Array.from({ length: columns - fitted.w + 1 }, (_, x) =>
      under(placed, { ...fitted, x }),
    )
      .filter((place) => !last || readingOrder(last, place) < 0)
      .sort(readingOrder)
    // There is always one: under the last item is after it.
    return [...placed, first ?? { ...fitted, x: 0, y: bottomOf(placed) }]
  }, [])
}
