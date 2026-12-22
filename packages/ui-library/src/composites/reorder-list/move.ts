/** `ids` with the item at `from` taken out and put back at `to` (both clamped); a new array. */
export function moveItem<T>(ids: readonly T[], from: number, to: number): readonly T[] {
  if (from < 0 || from >= ids.length) return ids
  const target = Math.max(0, Math.min(ids.length - 1, to))
  if (target === from) return ids
  const next = [...ids]
  const [item] = next.splice(from, 1)
  if (item === undefined) return ids
  next.splice(target, 0, item)
  return next
}

/** The index of the row the pointer is over: the row it is inside, else the nearest end. */
export function rowIndexAt(rects: readonly { top: number; bottom: number }[], y: number): number {
  if (rects.length === 0) return -1
  const inside = rects.findIndex((r) => y >= r.top && y < r.bottom)
  if (inside >= 0) return inside
  const first = rects[0]
  return first !== undefined && y < first.top ? 0 : rects.length - 1
}

/**
 * `all` with the items of `ordered` put in the order `ordered` gives, each into a position the
 * subset already held; the items outside the subset stay where they are. Items of `ordered`
 * that `all` does not hold are ignored, and any item of the subset `ordered` leaves out keeps
 * its place, so the result always holds exactly the items of `all`.
 */
export function reorderSubset<T>(all: readonly T[], ordered: readonly T[]): readonly T[] {
  const inSubset = new Set(ordered.filter((item) => all.includes(item)))
  const queue = [...inSubset]
  const left = all.filter((item) => inSubset.has(item) && !queue.includes(item))
  const sequence = [...queue, ...left]
  let next = 0
  return all.map((item) => {
    if (!inSubset.has(item)) return item
    const placed = sequence[next]
    next += 1
    return placed ?? item
  })
}
