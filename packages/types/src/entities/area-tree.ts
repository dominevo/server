/**
 * The area tree (planning#961): an area may sit inside another area, to any depth.
 *
 * `areaIncludes` is the ONE place descendants are computed. Every selector by
 * area (automation targets, device search, access grants, pickers) calls it, so
 * "a parent includes its children" cannot be answered two ways. All walks are
 * iterative and carry a visited set: a corrupt cycle terminates instead of spinning.
 */
import type { Area } from './entities.js'

function childIndex(areas: readonly Area[]): ReadonlyMap<string, readonly string[]> {
  const index = new Map<string, string[]>()
  for (const area of areas) {
    if (area.parentId === null) continue
    const siblings = index.get(area.parentId)
    if (siblings) siblings.push(area.id)
    else index.set(area.parentId, [area.id])
  }
  return index
}

/** The area `areaId` plus every descendant. An unknown id includes nothing. */
export function areaIncludes(areas: readonly Area[], areaId: string): ReadonlySet<string> {
  const included = new Set<string>()
  if (!areas.some((area) => area.id === areaId)) return included
  const children = childIndex(areas)
  const pending: string[] = [areaId]
  while (pending.length > 0) {
    const id = pending.pop()
    if (id === undefined || included.has(id)) continue
    included.add(id)
    pending.push(...(children.get(id) ?? []))
  }
  return included
}

/** The chain from the root down to `areaId`, root first. Unknown id: `[]`. Stops on a cycle. */
export function areaPath(areas: readonly Area[], areaId: string): readonly Area[] {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const chain: Area[] = []
  const seen = new Set<string>()
  let cursor = byId.get(areaId)
  while (cursor !== undefined && !seen.has(cursor.id)) {
    seen.add(cursor.id)
    chain.unshift(cursor)
    cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId)
  }
  return chain
}

/** True when giving `areaId` the parent `newParentId` makes the area its own ancestor. */
export function wouldCreateCycle(
  areas: readonly Area[],
  areaId: string,
  newParentId: string | null,
): boolean {
  if (newParentId === null) return false
  if (newParentId === areaId) return true
  return areaIncludes(areas, areaId).has(newParentId)
}
