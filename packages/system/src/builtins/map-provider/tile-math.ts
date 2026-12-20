/**
 * Web-mercator tile arithmetic, and the one place a tile address is judged (planning#1383).
 * A tile path reaches the upstream address only through {@link parseTileAddress}: three plain
 * decimal integers, `z` within the deepest zoom, `x` and `y` inside the `2^z` grid. Nothing else
 * of a request is ever copied into an upstream URL.
 */
export const TILE_SIZE_PX = 256
/** The deepest zoom a raster tile service serves. */
export const MAX_TILE_ZOOM = 19
/** Web mercator stops short of the poles. */
const MAX_LATITUDE = 85.0511287798

export interface TileAddress {
  readonly z: number
  readonly x: number
  readonly y: number
}

const DECIMAL = /^(0|[1-9][0-9]{0,2})$/

/** `z`, `x`, `y` as three path segments; `null` for anything that is not a tile of the grid. */
export function parseTileAddress(
  segments: readonly string[],
  maxZoom: number = MAX_TILE_ZOOM,
): TileAddress | null {
  if (segments.length !== 3) return null
  const [zText = '', xText = '', yText = ''] = segments
  if (!DECIMAL.test(zText) || !/^(0|[1-9][0-9]{0,7})$/.test(xText) || !/^(0|[1-9][0-9]{0,7})$/.test(yText)) {
    return null
  }
  const z = Number(zText)
  const x = Number(xText)
  const y = Number(yText)
  if (z > maxZoom) return null
  const side = 2 ** z
  return x < side && y < side ? { z, x, y } : null
}

/** The upstream URL of a tile: the template with its three placeholders filled by integers. */
export function fillTemplate(template: string, tile: TileAddress): string {
  return template
    .replaceAll('{z}', String(tile.z))
    .replaceAll('{x}', String(tile.x))
    .replaceAll('{y}', String(tile.y))
}

/** A usable template names all three placeholders and is an http(s) address. */
export function isTileTemplate(template: string): boolean {
  if (!['{z}', '{x}', '{y}'].every((p) => template.includes(p))) return false
  try {
    const probe = new URL(fillTemplate(template, { z: 0, x: 0, y: 0 }))
    return probe.protocol === 'https:' || probe.protocol === 'http:'
  } catch {
    return false
  }
}

function clampLatitude(latitude: number): number {
  return Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude))
}

/** The pixel of a position on the whole-world canvas at `zoom`. */
export function worldPixel(
  latitude: number,
  longitude: number,
  zoom: number,
): { readonly x: number; readonly y: number } {
  const scale = TILE_SIZE_PX * 2 ** zoom
  const sin = Math.sin((clampLatitude(latitude) * Math.PI) / 180)
  return {
    x: ((longitude + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  }
}

/** The position under a world pixel at `zoom` (the inverse of {@link worldPixel}). */
export function worldPosition(
  x: number,
  y: number,
  zoom: number,
): { readonly latitude: number; readonly longitude: number } {
  const scale = TILE_SIZE_PX * 2 ** zoom
  const n = Math.PI - (2 * Math.PI * y) / scale
  return {
    latitude: (Math.atan(Math.sinh(n)) * 180) / Math.PI,
    longitude: (x / scale) * 360 - 180,
  }
}
