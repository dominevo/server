import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  BUCKET_IMAGE_HASH_PATTERN,
  BUCKET_IMAGE_MAX_BYTES,
  BUCKET_IMAGE_MIME,
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  type CapCaller,
  type DataPlaneHandler,
  type IScopedLogger,
} from '@dominevo/types'
import type { BucketAssetStore } from './bucket-asset-store.js'
import { BUCKET_ASSET_UPLOAD_SEGMENT, type BucketImageService } from './bucket-image-service.js'

/** One year, immutable: the address is the content, so a changed image is a new address. */
export const BUCKET_ASSET_CACHE_CONTROL = 'private, max-age=31536000, immutable'

export interface BucketAssetPlaneDeps {
  readonly assets: BucketAssetStore
  readonly images: BucketImageService
  readonly logger: IScopedLogger
}

function header(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  return value === undefined || value.length === 0 ? null : value
}

/** The caller the HUB wrote from the verified credential, or null when it wrote none. */
function callerOf(req: IncomingMessage): CapCaller | null {
  const raw = header(req, CALLER_USER_ID_HEADER)
  if (raw === null) return null
  try {
    const userId = decodeURIComponent(raw)
    return userId === '' ? null : { userId, isAdmin: header(req, CALLER_IS_ADMIN_HEADER) === '1' }
  } catch {
    return null
  }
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

/** The body, or null once it grows past the limit (the request is then ended with the 413). */
async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const piece = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk)
    size += piece.length
    if (size > BUCKET_IMAGE_MAX_BYTES) return null
    chunks.push(piece)
  }
  return Buffer.concat(chunks)
}

function segmentsOf(url: string | undefined): readonly string[] {
  const [path = ''] = (url ?? '').split('?')
  return path.split('/').filter((part) => part.length > 0)
}

async function serveImage(
  deps: BucketAssetPlaneDeps,
  hash: string,
  res: ServerResponse,
): Promise<void> {
  // The pattern is checked before storage is touched: no path ever comes from the request.
  if (!BUCKET_IMAGE_HASH_PATTERN.test(hash)) return answer(res, 404, { reason: 'not-found' })
  const bytes = await deps.assets.get(hash)
  if (bytes === null) return answer(res, 404, { reason: 'not-found' })
  res.writeHead(200, {
    'content-type': BUCKET_IMAGE_MIME,
    'content-length': String(bytes.length),
    'cache-control': BUCKET_ASSET_CACHE_CONTROL,
    'x-content-type-options': 'nosniff',
  })
  res.end(bytes)
}

async function takeUpload(
  deps: BucketAssetPlaneDeps,
  ticket: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const caller = callerOf(req)
  if (caller === null) return answer(res, 401, { reason: 'no-caller' })
  // A device credential reads images; an upload is the person's own act, from the app.
  const binding = Number(header(req, CALLER_DEVICE_BINDING_HEADER))
  if (header(req, CALLER_DEVICE_BINDING_HEADER) !== null) {
    deps.logger.warn('bucket image upload refused: a device credential only reads', {
      ...(Number.isInteger(binding) ? { tags: { deviceId: binding } } : {}),
      meta: { userId: caller.userId },
    })
    return answer(res, 403, { reason: 'device-credential-reads-only' })
  }
  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > BUCKET_IMAGE_MAX_BYTES) {
    return answer(res, 413, { reason: 'too-large' })
  }
  const body = await readBody(req)
  if (body === null) return answer(res, 413, { reason: 'too-large' })
  const accepted = await deps.images.accept({ ticket, caller, body })
  if (accepted.kind === 'refused') {
    deps.logger.info('bucket image upload refused', {
      meta: { reason: accepted.reason, userId: caller.userId },
    })
    return answer(res, accepted.status, { reason: accepted.reason })
  }
  deps.logger.info('bucket image stored', {
    meta: { hash: accepted.image.hash, userId: caller.userId, bytes: body.length },
  })
  answer(res, 200, { hash: accepted.image.hash, mime: accepted.image.mime })
}

/**
 * The byte plane of the bucket and group images, served by the hub under
 * `/addon/provider-personal-devices/bucket-asset` to any signed-in person (the hub answers 401
 * before this runs):
 *   GET /<hash12>          → the PNG (a device credential reads only), immutable; 404 for an unknown or malformed hash
 *   PUT /upload/<ticket>   → the PNG body of a ticket `requestImageUpload` handed out
 */
export function createBucketAssetHandler(deps: BucketAssetPlaneDeps): DataPlaneHandler {
  return async (req, res) => {
    try {
      const [first, second] = segmentsOf(req.url)
      if (req.method === 'GET' && first !== undefined && second === undefined) {
        return await serveImage(deps, first, res)
      }
      if (
        req.method === 'PUT' &&
        first === BUCKET_ASSET_UPLOAD_SEGMENT &&
        second !== undefined &&
        segmentsOf(req.url).length === 2
      ) {
        return await takeUpload(deps, second, req, res)
      }
      answer(res, req.method === 'GET' || req.method === 'PUT' ? 404 : 405, { reason: 'not-found' })
    } catch (err: unknown) {
      deps.logger.warn('bucket asset plane failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answer(res, 500, { reason: 'failed' })
    }
  }
}
