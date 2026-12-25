import { readFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import type { IScopedLogger } from '@dominevo/types'
import { isItemId } from './naming.js'
import type { PersonPlaneHandler } from './plane-access.js'
import { resolveServable } from './servable.js'
import { TRICKPLAY_FILE_NAME, type TrickplayService, type TrickplaySource } from './trickplay.js'

export interface TrickplayPlaneDeps {
  /** The catalogued file of `itemId`; `null` when it has none, or `userId` may not see it. */
  readonly source: (itemId: string, userId: string) => Promise<TrickplaySource | null>
  readonly cache: Pick<TrickplayService, 'fileFor'>
  readonly roots: () => Promise<readonly string[]>
  readonly logger: IScopedLogger
}

function reject(res: ServerResponse, status: number, extra?: Record<string, string>): void {
  res.writeHead(status, { 'Content-Length': 0, ...extra })
  res.end()
}

/** The `trickplay` plane: `GET|HEAD /<itemId>/index.vtt` and `/<itemId>/sprite-<n>.jpg`. */
export function createTrickplayPlaneHandler(deps: TrickplayPlaneDeps): PersonPlaneHandler {
  return async (req, res, userId) => {
    const method = req.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') return reject(res, 405, { Allow: 'GET, HEAD' })
    const rawPath = (req.url ?? '/').split('?')[0] ?? '/'
    const segments = rawPath.replace(/^\//, '').split('/')
    let itemId: string
    let name: string
    try {
      if (segments.length !== 2) return reject(res, 404)
      itemId = decodeURIComponent(segments[0] ?? '')
      name = decodeURIComponent(segments[1] ?? '')
    } catch {
      return reject(res, 404)
    }
    if (!isItemId(itemId)) {
      deps.logger.warn('trickplay request refused: not an item id', {
        meta: { reason: 'bad-id' },
      })
      return reject(res, 404)
    }
    const tags = { itemId }
    if (!TRICKPLAY_FILE_NAME.test(name)) {
      deps.logger.info('trickplay request refused: not a trickplay file', {
        tags,
        meta: { reason: 'bad-name' },
      })
      return reject(res, 404)
    }
    // The client names an item and a file name; the media path and the cache path come only from here.
    const source = await deps.source(itemId, userId)
    if (source === null) {
      deps.logger.info('trickplay request refused: the item has no file', {
        tags,
        meta: { reason: 'no-file' },
      })
      return reject(res, 404)
    }
    if ((await resolveServable(source.path, await deps.roots())) === null) {
      deps.logger.warn('trickplay request refused: outside the library roots', {
        tags,
        meta: { reason: 'outside-roots' },
      })
      return reject(res, 404)
    }
    const path = await deps.cache.fileFor(source, name)
    if (path === null) {
      deps.logger.info('trickplay request refused: not generated yet', {
        tags,
        meta: { reason: 'not-ready' },
      })
      return reject(res, 404)
    }
    try {
      const body = await readFile(path)
      const isIndex = name === 'index.vtt'
      res.writeHead(200, {
        'Content-Type': isIndex ? 'text/vtt; charset=utf-8' : 'image/jpeg',
        'Content-Length': body.length,
        'Cache-Control': isIndex ? 'private, no-store' : 'private, max-age=3600',
      })
      if (method === 'HEAD') res.end()
      else res.end(body)
      deps.logger.debug('trickplay served', { tags, meta: { name } })
    } catch {
      deps.logger.warn('trickplay request refused: file vanished', {
        tags,
        meta: { reason: 'gone' },
      })
      reject(res, 404)
    }
  }
}
