/** Geometry of a zone on the normalized frame. */
export interface NormalizedPoint {
  readonly x: number
  readonly y: number
}

/** Ray casting; the polygon and the point are in the same normalized frame. */
export function pointInPolygon(p: NormalizedPoint, polygon: readonly NormalizedPoint[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]
    const b = polygon[j]
    if (a === undefined || b === undefined) continue
    const crosses = a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    if (crosses) inside = !inside
  }
  return inside
}
