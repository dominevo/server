import { readFile, stat } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import type { IScopedLogger } from '@dominevo/types'
import { isItemId } from './naming.js'
import type { PersonPlaneHandler } from './plane-access.js'
import { resolveServable } from './servable.js'
import { MAX_SUBTITLE_OFFSET_MS, toWebVtt } from './subtitle-convert.js'
import type { SubtitleSidecar } from './subtitle-sidecars.js'

/** A subtitle file larger than this is not a subtitle. */
export const SUBTITLE_MAX_BYTES = 5 * 1024 * 1024

export interface SubtitlePlaneDeps {
  /** The sidecars discovered next to the catalogued video of `itemId`; none when it has no file, or `userId` may not see it. */
  readonly sidecars: (itemId: string, userId: string) => Promise<readonly SubtitleSidecar[] | null>
  readonly roots: () => Promise<readonly string[]>
  readonly logger: IScopedLogger
}

function reject(res: ServerResponse, status: number, extra?: Record<string, string>): void {
  res.writeHead(status, { 'Content-Length': 0, ...extra })
  res.end()
}

/** `offsetMs` from a query: absent is 0; anything but a bounded signed integer is `null` (refused). */
export function parseOffsetMs(query: string): number | null {
  const raw = new URLSearchParams(query).get('offsetMs')
  if (raw === null) return 0
  if (!/^-?\d{1,7}$/.test(raw)) return null
  const value = Number(raw)
  return Math.abs(value) <= MAX_SUBTITLE_OFFSET_MS ? value : null
}

/** The `subtitle` plane: `GET|HEAD /<itemId>/<sidecarId>[?offsetMs=N]` answers one sidecar as WebVTT. */
export function createSubtitlePlaneHandler(deps: SubtitlePlaneDeps): PersonPlaneHandler {
  return async (req, res, userId) => {
    const method = req.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') return reject(res, 405, { Allow: 'GET, HEAD' })
    const [rawPath = '/', query = ''] = (req.url ?? '/').split('?')
    const segments = rawPath.replace(/^\//, '').split('/')
    let itemId: string
    let sidecar: string
    try {
      if (segments.length !== 2) return reject(res, 404)
      itemId = decodeURIComponent(segments[0] ?? '')
      sidecar = decodeURIComponent(segments[1] ?? '')
    } catch {
      return reject(res, 404)
    }
    if (!isItemId(itemId)) {
      deps.logger.warn('subtitle request refused: not an item id', {
        meta: { reason: 'bad-id' },
      })
      return reject(res, 404)
    }
    const tags = { itemId }
    const offsetMs = parseOffsetMs(query)
    if (offsetMs === null) {
      deps.logger.info('subtitle request refused: bad offset', {
        tags,
        meta: { reason: 'bad-offset' },
      })
      return reject(res, 400)
    }
    // The client names an id; the path comes only from the sidecars discovered for this item.
    const known = (await deps.sidecars(itemId, userId))?.find(
      (candidate) => candidate.id === sidecar,
    )
    if (known === undefined) {
      deps.logger.info('subtitle request refused: not a sidecar of this item', {
        tags,
        meta: { reason: 'not-a-sidecar' },
      })
      return reject(res, 404)
    }
    const path = await resolveServable(known.filePath, await deps.roots())
    if (path === null) {
      deps.logger.warn('subtitle request refused: outside the library roots', {
        tags,
        meta: { reason: 'outside-roots' },
      })
      return reject(res, 404)
    }
    try {
      if ((await stat(path)).size > SUBTITLE_MAX_BYTES) {
        deps.logger.warn('subtitle request refused: file too large', {
          tags,
          meta: { reason: 'too-large' },
        })
        return reject(res, 404)
      }
      const body = Buffer.from(
        toWebVtt(await readFile(path, 'utf8'), known.format, offsetMs),
        'utf8',
      )
      res.writeHead(200, {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'private, no-store',
      })
      if (method === 'HEAD') res.end()
      else res.end(body)
      deps.logger.debug('subtitle served', {
        tags,
        meta: { sidecar, format: known.format, offsetMs },
      })
    } catch {
      deps.logger.warn('subtitle request refused: file vanished', {
        tags,
        meta: { reason: 'gone' },
      })
      reject(res, 404)
    }
  }
}
