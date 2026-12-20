/**
 * The picture half of the map provider (planning#1383): tiles from the tile client, markers and
 * the credit line composited by sharp (libvips, off the event loop). Pure arithmetic plus the
 * tile client it is handed; nothing here knows a request or a ticket.
 *
 * A picture of `scale` 2 draws the tiles one zoom level deeper, so it is crisp, not stretched.
 * The credit line is part of the pixels: a picture of a map that leaves it out is not allowed
 * out of the hub.
 */
import type { MapMarker, StaticMapRequest } from '@dominevo/types'
import sharp, { type OverlayOptions } from 'sharp'
import type { TileClient } from './tile-client.js'
import { TILE_SIZE_PX, worldPixel, type TileAddress } from './tile-math.js'

/** More tiles than this is a request that should have been a smaller picture. */
export const MAX_TILES_PER_PICTURE = 100
const FIT_PADDING_PX = 48
const SINGLE_MARKER_ZOOM = 15
const BACKGROUND = { r: 229, g: 227, b: 223 }

const MARKER_STYLE: Readonly<
  Record<MapMarker['kind'], { readonly fill: string; readonly radius: number }>
> = {
  current: { fill: '#2563eb', radius: 9 },
  stay: { fill: '#64748b', radius: 6 },
  selected: { fill: '#ea580c', radius: 11 },
}

export type StaticRender =
  | { readonly ok: true; readonly png: Buffer; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly reason: 'invalid' | 'failed' }

export interface StaticMapContext {
  readonly tiles: TileClient
  readonly attribution: string
  readonly maxZoom: number
}

interface Frame {
  /** Effective zoom the tiles are drawn at. */
  readonly zoom: number
  /** World pixel of the picture's centre at that zoom. */
  readonly cx: number
  readonly cy: number
}

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** Where the picture looks, or null when the request names nothing to look at. */
export function frameOf(request: StaticMapRequest, maxZoom: number): Frame | null {
  const lift = request.scale - 1
  const width = request.widthPx * request.scale
  const height = request.heightPx * request.scale
  if (request.view.kind === 'center') {
    const zoom = Math.min(request.view.zoom + lift, maxZoom)
    const c = worldPixel(request.view.center.latitude, request.view.center.longitude, zoom)
    return { zoom, cx: c.x, cy: c.y }
  }
  if (request.markers.length === 0) return null
  const deepest = Math.min(SINGLE_MARKER_ZOOM + lift, maxZoom)
  const pad = FIT_PADDING_PX * request.scale
  for (let zoom = deepest; zoom >= 0; zoom--) {
    const px = request.markers.map((m) => worldPixel(m.latitude, m.longitude, zoom))
    const minX = Math.min(...px.map((p) => p.x))
    const maxX = Math.max(...px.map((p) => p.x))
    const minY = Math.min(...px.map((p) => p.y))
    const maxY = Math.max(...px.map((p) => p.y))
    if (maxX - minX <= width - 2 * pad && maxY - minY <= height - 2 * pad) {
      return { zoom, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
    }
  }
  const px = worldPixel(request.markers[0]!.latitude, request.markers[0]!.longitude, 0)
  return { zoom: 0, cx: px.x, cy: px.y }
}

interface Placement {
  readonly address: TileAddress
  /** Where the tile's top-left sits on the picture, possibly off its edge. */
  readonly left: number
  readonly top: number
}

function placements(frame: Frame, width: number, height: number): readonly Placement[] {
  const side = 2 ** frame.zoom
  const originX = frame.cx - width / 2
  const originY = frame.cy - height / 2
  const firstX = Math.floor(originX / TILE_SIZE_PX)
  const lastX = Math.floor((originX + width - 1) / TILE_SIZE_PX)
  const firstY = Math.floor(originY / TILE_SIZE_PX)
  const lastY = Math.floor((originY + height - 1) / TILE_SIZE_PX)
  const out: Placement[] = []
  for (let ty = firstY; ty <= lastY; ty++) {
    if (ty < 0 || ty >= side) continue
    for (let tx = firstX; tx <= lastX; tx++) {
      const wrapped = ((tx % side) + side) % side
      out.push({
        address: { z: frame.zoom, x: wrapped, y: ty },
        left: Math.round(tx * TILE_SIZE_PX - originX),
        top: Math.round(ty * TILE_SIZE_PX - originY),
      })
    }
  }
  return out
}

/** One tile cut to the part that lies on the picture; null when none of it does. */
async function layerOf(
  bytes: Buffer,
  left: number,
  top: number,
  width: number,
  height: number,
): Promise<OverlayOptions | null> {
  const cropLeft = Math.max(0, -left)
  const cropTop = Math.max(0, -top)
  const cropWidth = Math.min(TILE_SIZE_PX, width - left) - cropLeft
  const cropHeight = Math.min(TILE_SIZE_PX, height - top) - cropTop
  if (cropWidth <= 0 || cropHeight <= 0) return null
  const tile = await sharp(bytes).resize(TILE_SIZE_PX, TILE_SIZE_PX, { fit: 'fill' }).png().toBuffer()
  const cut =
    cropLeft === 0 && cropTop === 0 && cropWidth === TILE_SIZE_PX && cropHeight === TILE_SIZE_PX
      ? tile
      : await sharp(tile)
          .extract({ left: cropLeft, top: cropTop, width: cropWidth, height: cropHeight })
          .png()
          .toBuffer()
  return { input: cut, left: Math.max(0, left), top: Math.max(0, top) }
}

/** The credit line, drawn bottom right on a translucent plate. */
export function attributionSvg(
  text: string,
  width: number,
  height: number,
  scale: number,
): Buffer {
  const fontSize = 11 * scale
  const plateWidth = Math.min(width, Math.ceil(text.length * fontSize * 0.58 + 10 * scale))
  const plateHeight = Math.ceil(fontSize * 1.6)
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}">` +
      `<rect x="${String(width - plateWidth)}" y="${String(height - plateHeight)}" width="${String(plateWidth)}" height="${String(plateHeight)}" fill="#ffffff" fill-opacity="0.78"/>` +
      `<text x="${String(width - 5 * scale)}" y="${String(height - plateHeight / 2 + fontSize * 0.35)}" font-family="sans-serif" font-size="${String(fontSize)}" fill="#334155" text-anchor="end">${escapeXml(text)}</text>` +
      `</svg>`,
  )
}

function markersSvg(
  markers: readonly MapMarker[],
  frame: Frame,
  width: number,
  height: number,
  scale: number,
): Buffer {
  const originX = frame.cx - width / 2
  const originY = frame.cy - height / 2
  // The current position is drawn last, so it is never hidden under a stay.
  const order: Record<MapMarker['kind'], number> = { stay: 0, selected: 1, current: 2 }
  const shapes = [...markers]
    .sort((a, b) => order[a.kind] - order[b.kind])
    .map((m) => {
      const p = worldPixel(m.latitude, m.longitude, frame.zoom)
      const style = MARKER_STYLE[m.kind]
      const x = (p.x - originX).toFixed(1)
      const y = (p.y - originY).toFixed(1)
      const r = style.radius * scale
      return (
        `<circle cx="${x}" cy="${y}" r="${String(r + 3 * scale)}" fill="#ffffff"/>` +
        `<circle cx="${x}" cy="${y}" r="${String(r)}" fill="${style.fill}"/>`
      )
    })
    .join('')
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}">${shapes}</svg>`,
  )
}

export async function renderStaticMap(
  request: StaticMapRequest,
  context: StaticMapContext,
): Promise<StaticRender> {
  const width = request.widthPx * request.scale
  const height = request.heightPx * request.scale
  const frame = frameOf(request, context.maxZoom)
  if (frame === null) return { ok: false, reason: 'invalid' }
  const wanted = placements(frame, width, height)
  if (wanted.length > MAX_TILES_PER_PICTURE) return { ok: false, reason: 'invalid' }
  const fetched = await Promise.all(wanted.map((w) => context.tiles.getTile(w.address)))
  const layers: OverlayOptions[] = []
  for (let i = 0; i < wanted.length; i++) {
    const outcome = fetched[i]
    const place = wanted[i]
    if (outcome === undefined || place === undefined || outcome.kind === 'failed') {
      return { ok: false, reason: 'failed' }
    }
    try {
      const layer = await layerOf(outcome.tile.bytes, place.left, place.top, width, height)
      if (layer !== null) layers.push(layer)
    } catch {
      return { ok: false, reason: 'failed' }
    }
  }
  try {
    let base = await sharp({
      create: { width, height, channels: 3, background: BACKGROUND },
    })
      .composite(layers)
      .png()
      .toBuffer()
    if (request.theme === 'dark') {
      base = await sharp(base).negate({ alpha: false }).modulate({ hue: 180 }).png().toBuffer()
    }
    const png = await sharp(base)
      .composite([
        { input: markersSvg(request.markers, frame, width, height, request.scale) },
        { input: attributionSvg(context.attribution, width, height, request.scale) },
      ])
      .png()
      .toBuffer()
    return { ok: true, png, width, height }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
