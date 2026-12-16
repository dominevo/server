/**
 * The artifact byte plane, served by the hub under `/addon/artifacts/a/`:
 *
 *   GET|HEAD /<id>        the bytes, to an administrator, to any signed-in principal when the row
 *                         says `signed-in` (a device credential included), to the listed users when
 *                         it says `users`. Immutable cache, etag = the id, one `Range`.
 *   PUT /upload/<ticket>  the raw image of a ticket `openUpload` handed out, by the person it was
 *                         handed to (never a device credential); answers the staged row's summary.
 *
 * Every refusal to READ is the same 404 `unknown`: an id that does not exist, one that is
 * malformed and one the caller may not read look alike from outside. The real reason goes to the
 * log, with `tags: { deviceId }` when the request carried a device binding.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  ARTIFACT_ID_PATTERN,
  ARTIFACT_MAX_BYTES,
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  type ArtifactRow,
  type CapCaller,
  type DataPlaneHandler,
  type IScopedLogger,
} from '@dominevo/types'
import { readCapped } from './artifact-read-capped.js'
import { normalizeImage } from './artifact-image.js'
import type { ArtifactService } from './artifact-service.js'
import type { ArtifactUploadTickets } from './artifact-tickets.js'

export const ARTIFACT_UPLOAD_SEGMENT = 'upload'

/** How long an oversized upload may keep writing (discarded) after its 413. */
const DRAIN_LIMIT_MS = 2000

/** One year, immutable: the bytes behind an id never change, a new crop is a new id. */
export const ARTIFACT_CACHE_CONTROL = 'private, max-age=31536000, immutable'

export interface ArtifactPlaneDeps {
  readonly service: ArtifactService
  readonly tickets: ArtifactUploadTickets
  readonly logger: IScopedLogger
}

export interface ByteRange {
  readonly start: number
  readonly end: number
}

/**
 * Parse a single-range `Range` header against a known length. `null` means "send the whole thing"
 * (absent, malformed, multi-range); `'unsatisfiable'` is a 416.
 */
export function parseByteRange(
  header: string | undefined,
  length: number,
): ByteRange | null | 'unsatisfiable' {
  if (header === undefined) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (match === null) return null
  const rawStart = match[1] ?? ''
  const rawEnd = match[2] ?? ''
  if (rawStart === '' && rawEnd === '') return null
  if (length === 0) return 'unsatisfiable'
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (suffix === 0) return 'unsatisfiable'
    return { start: Math.max(0, length - suffix), end: length - 1 }
  }
  const start = Number(rawStart)
  if (start >= length) return 'unsatisfiable'
  const end = rawEnd === '' ? length - 1 : Math.min(Number(rawEnd), length - 1)
  if (end < start) return 'unsatisfiable'
  return { start, end }
}

function header(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  return value === undefined || value.length === 0 ? null : value
}

/** The caller the HUB wrote from the verified credential, or null when it wrote none. */
export function callerOfRequest(req: IncomingMessage): CapCaller | null {
  const raw = header(req, CALLER_USER_ID_HEADER)
  if (raw === null) return null
  try {
    const userId = decodeURIComponent(raw)
    return userId === '' ? null : { userId, isAdmin: header(req, CALLER_IS_ADMIN_HEADER) === '1' }
  } catch {
    return null
  }
}

/** The personal device the credential is bound to, or null for a person's session. */
function deviceBindingOf(req: IncomingMessage): number | null {
  const raw = header(req, CALLER_DEVICE_BINDING_HEADER)
  if (raw === null) return null
  const id = Number(raw)
  return Number.isInteger(id) ? id : null
}

/** `tags: { deviceId }` for a log line about a request that carried a device binding, else nothing. */
function deviceTagsOf(req: IncomingMessage): { readonly tags?: { readonly deviceId: number } } {
  const deviceId = deviceBindingOf(req)
  return deviceId === null ? {} : { tags: { deviceId } }
}

function answer(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(text)),
    'cache-control': 'no-store',
  })
  res.end(text)
}

/** Whether the caller may read the row: an administrator always, else the row's policy. */
export function mayRead(row: ArtifactRow, caller: CapCaller): boolean {
  if (caller.isAdmin) return true
  if (row.read.kind === 'signed-in') return true
  return row.read.userIds.includes(caller.userId)
}

function segmentsOf(url: string | undefined): readonly string[] {
  const [path = ''] = (url ?? '').split('?')
  return path.split('/').filter((part) => part.length > 0)
}

export function createArtifactPlaneHandler(deps: ArtifactPlaneDeps): DataPlaneHandler {
  const unknown = (req: IncomingMessage, res: ServerResponse, why: string, id: string): void => {
    deps.logger.info('artifact read refused', {
      ...deviceTagsOf(req),
      meta: { why, id: ARTIFACT_ID_PATTERN.test(id) ? id : '(malformed)' },
    })
    answer(res, 404, { reason: 'unknown' })
  }

  const serve = async (req: IncomingMessage, res: ServerResponse, id: string): Promise<void> => {
    const caller = callerOfRequest(req)
    if (caller === null) return unknown(req, res, 'no-caller', id)
    if (!ARTIFACT_ID_PATTERN.test(id)) return unknown(req, res, 'malformed-id', id)
    const row = await deps.service.describe(id)
    if (row === null) return unknown(req, res, 'no-such-artifact', id)
    if (!mayRead(row, caller)) return unknown(req, res, 'not-allowed', id)
    const etag = `"${id}"`
    if (header(req, 'if-none-match') === etag) {
      res.writeHead(304, { etag, 'cache-control': ARTIFACT_CACHE_CONTROL })
      res.end()
      return
    }
    const bytes = await deps.service.readBytes(id)
    if (bytes === null) {
      deps.logger.warn('artifact bytes gone: the row outlived its body', { meta: { id } })
      return unknown(req, res, 'bytes-gone', id)
    }
    const base = {
      'content-type': row.mime,
      etag,
      'cache-control': ARTIFACT_CACHE_CONTROL,
      'x-content-type-options': 'nosniff',
      'accept-ranges': 'bytes',
    }
    const range = parseByteRange(header(req, 'range') ?? undefined, bytes.length)
    if (range === 'unsatisfiable') {
      res.writeHead(416, { 'content-range': `bytes */${String(bytes.length)}` })
      res.end()
      return
    }
    const head = req.method === 'HEAD'
    if (range === null) {
      res.writeHead(200, { ...base, 'content-length': String(bytes.length) })
      res.end(head ? undefined : bytes)
      return
    }
    const slice = bytes.subarray(range.start, range.end + 1)
    res.writeHead(206, {
      ...base,
      'content-length': String(slice.length),
      'content-range': `bytes ${String(range.start)}-${String(range.end)}/${String(bytes.length)}`,
    })
    res.end(head ? undefined : slice)
  }

  const upload = async (
    req: IncomingMessage,
    res: ServerResponse,
    ticketId: string,
  ): Promise<void> => {
    const caller = callerOfRequest(req)
    if (caller === null) return answer(res, 401, { reason: 'no-caller' })
    if (header(req, CALLER_DEVICE_BINDING_HEADER) !== null) {
      deps.logger.warn('artifact upload refused: a device credential only reads', {
        ...deviceTagsOf(req),
        meta: { userId: caller.userId },
      })
      return answer(res, 403, { reason: 'device-credential-reads-only' })
    }
    const ticket = deps.tickets.take(ticketId)
    if (ticket === null || ticket.userId !== caller.userId) {
      deps.logger.info('artifact upload refused: ticket', {
        ...deviceTagsOf(req),
        meta: { userId: caller.userId, why: ticket === null ? 'unknown-or-spent' : 'not-yours' },
      })
      return answer(res, 403, { reason: 'ticket-refused' })
    }
    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > ARTIFACT_MAX_BYTES) {
      return answer(res, 413, { reason: 'too-large' })
    }
    const body = await readCapped(req, 'drain')
    if (body === null) {
      // Answer now and let the client finish its write (discarded): hanging up on a writer resets
      // the connection and it never sees the 413. A client that never stops is cut after a while.
      answer(res, 413, { reason: 'too-large' })
      const cut = setTimeout(() => req.destroy(), DRAIN_LIMIT_MS)
      cut.unref()
      req.once('close', () => clearTimeout(cut))
      return
    }
    const image = await normalizeImage(body)
    if (!image.ok) {
      deps.logger.info('artifact upload refused: body', {
        ...deviceTagsOf(req),
        meta: { userId: caller.userId, reason: image.reason },
      })
      return answer(res, image.reason === 'too-large' ? 413 : 400, { reason: image.reason })
    }
    const stored = await deps.service.store({
      owner: ticket.owner,
      read: ticket.read,
      actor: { userId: caller.userId, isAdmin: caller.isAdmin },
      image: image.image,
    })
    if (!stored.ok) return answer(res, 409, { reason: stored.reason })
    answer(res, 200, {
      id: stored.artifact.id,
      mime: stored.artifact.mime,
      sizeBytes: stored.artifact.sizeBytes,
      width: stored.artifact.width,
      height: stored.artifact.height,
    })
  }

  return async (req, res) => {
    try {
      const parts = segmentsOf(req.url)
      const [first, second] = parts
      if (
        (req.method === 'GET' || req.method === 'HEAD') &&
        first !== undefined &&
        parts.length === 1
      ) {
        return await serve(req, res, first)
      }
      if (
        req.method === 'PUT' &&
        first === ARTIFACT_UPLOAD_SEGMENT &&
        second !== undefined &&
        parts.length === 2
      ) {
        return await upload(req, res, second)
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        return unknown(req, res, 'bad-path', first ?? '')
      }
      answer(res, req.method === 'PUT' ? 404 : 405, { reason: 'unknown' })
    } catch (err: unknown) {
      deps.logger.warn('artifact plane failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answer(res, 503, { reason: 'unavailable' })
    }
  }
}
