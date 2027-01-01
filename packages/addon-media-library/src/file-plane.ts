import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { extname } from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { isItemId } from './naming.js'
import type { PersonPlaneHandler } from './plane-access.js'
import { resolveServable } from './servable.js'

export type RangeSpec =
  | { readonly kind: 'full' }
  | { readonly kind: 'range'; readonly start: number; readonly end: number }
  | { readonly kind: 'unsatisfiable' }

/**
 * Parse one `Range: bytes=…` header against a file of `size` bytes. A header this server does not
 * understand, and a multi-range one, is served as the whole file (200), which RFC 9110 allows.
 */
export function parseRange(header: string | undefined, size: number): RangeSpec {
  if (header === undefined) return { kind: 'full' }
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (match === null) return { kind: 'full' }
  const [, first = '', last = ''] = match
  if (first === '' && last === '') return { kind: 'full' }
  if (first === '') {
    const suffix = Number(last)
    if (suffix === 0 || size === 0) return { kind: 'unsatisfiable' }
    return { kind: 'range', start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(first)
  if (start >= size) return { kind: 'unsatisfiable' }
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1)
  if (end < start) return { kind: 'full' }
  return { kind: 'range', start, end }
}

export const CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  ['.mkv', 'video/x-matroska'],
  ['.mp4', 'video/mp4'],
  ['.m4v', 'video/mp4'],
  ['.webm', 'video/webm'],
  ['.mov', 'video/quicktime'],
  ['.avi', 'video/x-msvideo'],
  ['.ts', 'video/mp2t'],
])

/** How often a response still being sent asks whether its title was hidden from the person meanwhile. */
export const DEFAULT_RECHECK_MS = 10_000
/** This many answers in a row that cannot be read end the response, as an unreadable answer refuses a new one. */
const RECHECK_FAILURES_MAX = 3

/** A peer that takes no byte for this long while we hold the chunk is cut. */
export const DEFAULT_STALL_MS = 30_000

export interface FilePlaneDeps {
  /** The catalogued local path of `itemId`, or `null` when there is none `userId` may see. A client never names a path. */
  readonly lookup: (itemId: string, userId: string) => Promise<string | null>
  readonly roots: () => Promise<readonly string[]>
  readonly logger: IScopedLogger
  /** Whether `itemId` was hidden from `userId` since it was looked up; throws when that cannot be read. */
  readonly becameHidden: (itemId: string, userId: string) => Promise<boolean>
  readonly recheckMs?: number
  readonly stallMs?: number
  /** A stream is about to be served: someone is playing. */
  readonly onStream?: () => void
  /** A body of this item is being sent; the answer is called when it ends. */
  readonly onSending?: (itemId: string) => () => void
}

export type PumpExit =
  | 'finished'
  | 'client-closed'
  | 'stalled'
  | 'read-error'
  | 'hidden'
  | 'access-unreadable'

/** Asks again and again whether a response may go on. */
export interface Recheck {
  readonly everyMs: number
  readonly hidden: () => Promise<boolean>
}

/** Stream `start..end` of `path` to `res`, honouring backpressure; never reads a chunk the socket has not taken. */
export function pump(
  path: string,
  start: number,
  end: number,
  res: ServerResponse,
  stallMs: number,
  recheck: Recheck,
): Promise<{ readonly exit: PumpExit; readonly sent: number }> {
  return new Promise((resolve) => {
    const file = createReadStream(path, { start, end })
    let sent = 0
    let settled = false
    let timer: NodeJS.Timeout | null = null
    let next: NodeJS.Timeout | null = null
    let failures = 0
    const settle = (exit: PumpExit): void => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      if (next !== null) clearTimeout(next)
      file.destroy()
      resolve({ exit, sent })
    }
    const cut = (exit: PumpExit): void => {
      if (settled) return
      settle(exit)
      res.destroy()
    }
    // One request can carry a whole film, so what was true when it started is asked again while it runs.
    const askLater = (): void => {
      if (!settled) next = setTimeout(ask, recheck.everyMs)
    }
    const ask = (): void => {
      recheck.hidden().then(
        (hidden) => {
          failures = 0
          if (hidden) cut('hidden')
          else askLater()
        },
        () => {
          failures += 1
          if (failures >= RECHECK_FAILURES_MAX) cut('access-unreadable')
          else askLater()
        },
      )
    }
    askLater()
    file.on('data', (chunk) => {
      const bytes = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
      sent += bytes
      if (res.write(chunk)) return
      file.pause()
      timer = setTimeout(() => {
        res.destroy()
        settle('stalled')
      }, stallMs)
      res.once('drain', () => {
        if (timer !== null) clearTimeout(timer)
        timer = null
        if (!settled) file.resume()
      })
    })
    file.on('end', () => {
      res.end()
      settle('finished')
    })
    file.on('error', () => {
      res.destroy()
      settle('read-error')
    })
    res.on('close', () => settle(sent > 0 && res.writableFinished ? 'finished' : 'client-closed'))
  })
}

function reject(res: ServerResponse, status: number, extra?: Record<string, string>): void {
  res.writeHead(status, { 'Content-Length': 0, ...extra })
  res.end()
}

/** The `file` plane: `GET|HEAD /<itemId>` direct-plays the catalogued file with real HTTP Range. */
export function createFilePlaneHandler(deps: FilePlaneDeps): PersonPlaneHandler {
  const stallMs = deps.stallMs ?? DEFAULT_STALL_MS
  const recheckMs = deps.recheckMs ?? DEFAULT_RECHECK_MS
  return async (req, res, userId) => {
    const method = req.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') return reject(res, 405, { Allow: 'GET, HEAD' })
    const raw = (req.url ?? '/').split('?')[0] ?? '/'
    let itemId: string
    try {
      itemId = decodeURIComponent(raw.replace(/^\//, ''))
    } catch {
      deps.logger.warn('file request refused: bad escape', {
        meta: { reason: 'bad-id' },
      })
      return reject(res, 404)
    }
    if (!isItemId(itemId)) {
      deps.logger.warn('file request refused: not an item id', {
        meta: { reason: 'bad-id' },
      })
      return reject(res, 404)
    }
    const tags = { itemId }
    const catalogued = await deps.lookup(itemId, userId)
    if (catalogued === null) {
      deps.logger.info('file request refused: not catalogued', {
        tags,
        meta: { reason: 'not-catalogued' },
      })
      return reject(res, 404)
    }
    const path = await resolveServable(catalogued, await deps.roots())
    if (path === null) {
      deps.logger.warn('file request refused: outside the library roots', {
        tags,
        meta: { reason: 'outside-roots' },
      })
      return reject(res, 404)
    }
    let size: number
    try {
      size = (await stat(path)).size
    } catch {
      deps.logger.warn('file request refused: file vanished', {
        tags,
        meta: { reason: 'gone' },
      })
      return reject(res, 404)
    }
    deps.onStream?.()
    const range = parseRange(headerOf(req.headers.range), size)
    if (range.kind === 'unsatisfiable') {
      deps.logger.info('file request refused: range out of bounds', {
        tags,
        meta: { reason: 'range', size },
      })
      return reject(res, 416, { 'Content-Range': `bytes */${size}` })
    }
    const start = range.kind === 'range' ? range.start : 0
    const end = range.kind === 'range' ? range.end : size - 1
    const headers: Record<string, string | number> = {
      'Accept-Ranges': 'bytes',
      'Content-Type': CONTENT_TYPES.get(extname(path).toLowerCase()) ?? 'application/octet-stream',
      'Content-Length': size === 0 ? 0 : end - start + 1,
      'Cache-Control': 'private, no-store',
    }
    if (range.kind === 'range') headers['Content-Range'] = `bytes ${start}-${end}/${size}`
    res.writeHead(range.kind === 'range' ? 206 : 200, headers)
    if (method === 'HEAD' || size === 0) {
      res.end()
      return
    }
    const sentAll = deps.onSending?.(itemId)
    const { exit, sent } = await pump(path, start, end, res, stallMs, {
      everyMs: recheckMs,
      hidden: () => deps.becameHidden(itemId, userId),
    }).finally(() => sentAll?.())
    const line = {
      tags,
      meta: {
        status: range.kind === 'range' ? 206 : 200,
        start,
        end,
        sent,
        exit,
      },
    }
    if (exit === 'finished') deps.logger.debug('file served', line)
    else deps.logger.info(`file stream ended early: ${exit}`, line)
  }
}

function headerOf(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}
