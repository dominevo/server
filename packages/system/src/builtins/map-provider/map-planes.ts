/**
 * The two routes of the map provider's data plane (planning#1383), served by the hub under
 * `/addon/map-provider/`:
 *
 *   GET /tiles/<z>/<x>/<y>   a tile through the proxy and its cache, to any signed-in principal;
 *   GET /static/<ticket>     ONE rendered picture, to the person its ticket was minted for.
 *
 * The tile path is parsed strictly (three plain integers inside the grid) before anything reaches
 * an upstream URL. A refused picture read is one uniform 404, whatever the reason; the reason
 * goes to the log, tagged with the device when the credential is bound to one.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  type IScopedLogger,
} from '@dominevo/types'
import type { BoundedDiskCache } from './bounded-disk-cache.js'
import type { StaticTickets } from './static-tickets.js'
import type { TileClient } from './tile-client.js'
import { parseTileAddress } from './tile-math.js'

export const TILE_BROWSER_MAX_AGE_S: number = 24 * 60 * 60

function header(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  return value === undefined || value.length === 0 ? null : value
}

function segmentsOf(url: string | undefined): readonly string[] {
  const [path = ''] = (url ?? '').split('?')
  return path.split('/').filter((part) => part.length > 0)
}

function answer(res: ServerResponse, status: number, reason: string): void {
  const text = JSON.stringify({ reason })
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(text)),
    'cache-control': 'no-store',
  })
  res.end(text)
}

function deviceTagsOf(req: IncomingMessage): { readonly tags?: { readonly deviceId: number } } {
  const id = Number(header(req, CALLER_DEVICE_BINDING_HEADER))
  return Number.isInteger(id) && id > 0 ? { tags: { deviceId: id } } : {}
}

function userOf(req: IncomingMessage): string | null {
  const raw = header(req, CALLER_USER_ID_HEADER)
  if (raw === null) return null
  try {
    const id = decodeURIComponent(raw)
    return id === '' ? null : id
  } catch {
    return null
  }
}

export interface TilePlaneDeps {
  readonly tiles: TileClient
  readonly maxZoom: number
  readonly logger: IScopedLogger
}

export function createTilePlaneHandler(deps: TilePlaneDeps): DataPlaneHandler {
  return async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return answer(res, 405, 'method')
      const address = parseTileAddress(segmentsOf(req.url), deps.maxZoom)
      if (address === null) {
        deps.logger.info('map tile refused: not a tile of the grid', { ...deviceTagsOf(req) })
        return answer(res, 404, 'unknown')
      }
      const outcome = await deps.tiles.getTile(address)
      if (outcome.kind === 'failed') return answer(res, 502, 'unavailable')
      res.writeHead(200, {
        'content-type': outcome.tile.contentType,
        'content-length': String(outcome.tile.bytes.length),
        'cache-control': `private, max-age=${String(TILE_BROWSER_MAX_AGE_S)}`,
        'x-content-type-options': 'nosniff',
        'x-map-cache': outcome.cache,
      })
      res.end(req.method === 'HEAD' ? undefined : outcome.tile.bytes)
    } catch (err: unknown) {
      deps.logger.warn('map tile plane failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answer(res, 503, 'unavailable')
    }
  }
}

export interface StaticPlaneDeps {
  readonly tickets: StaticTickets
  readonly pictures: BoundedDiskCache
  readonly logger: IScopedLogger
}

export function createStaticPlaneHandler(deps: StaticPlaneDeps): DataPlaneHandler {
  return async (req, res) => {
    const refuse = (why: string): void => {
      deps.logger.info('map picture read refused', { ...deviceTagsOf(req), meta: { why } })
      answer(res, 404, 'unknown')
    }
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return answer(res, 405, 'method')
      const parts = segmentsOf(req.url)
      const [ticketId] = parts
      if (ticketId === undefined || parts.length !== 1) return refuse('bad-path')
      const caller = userOf(req)
      if (caller === null) return refuse('no-caller')
      // The owner is checked BEFORE the ticket is spent: a wrong-person request must not burn it.
      const seen = deps.tickets.peek(ticketId)
      if (seen === null) return refuse('unknown-or-spent')
      if (seen.userId !== null && seen.userId !== caller) return refuse('not-yours')
      const ticket = deps.tickets.take(ticketId)
      if (ticket === null) return refuse('unknown-or-spent')
      const picture = await deps.pictures.get(ticket.pictureKey)
      if (picture === null) return refuse('picture-gone')
      res.writeHead(200, {
        'content-type': picture.contentType,
        'content-length': String(picture.bytes.length),
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      })
      res.end(req.method === 'HEAD' ? undefined : picture.bytes)
    } catch (err: unknown) {
      deps.logger.warn('map picture plane failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answer(res, 503, 'unavailable')
    }
  }
}
