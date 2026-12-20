/**
 * `GET media/<deliveryId>/<kind>[/<n>]` — the bytes of one delivery's media for the phone's
 * device credential (planning#1285 S3). The hub's gate has already answered the typed 401
 * (`revoked` | `rotated` | `expired` | `scope`); this adds the delivery's own refusals:
 * `no-caller` 401, `not-owner` answered 404 `unknown` (logged as `not-owner`), `unknown` | `expired` | `no-such-media` 404.
 *
 * `?w=<px>` on a still or a GIF answers a copy no wider than `w` (clamped to 64..1280, aspect kept,
 * never upscaled); `w` that is not a positive integer is 400 `invalid-width`; a clip and an audio
 * track ignore it. `HEAD` answers the headers (content-length included) of the same GET.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  type IScopedLogger,
} from '@dominevo/types'
import { NcDeliveryIndex, deliveryIdOfSegment } from './delivery-index.js'
import type { NcArtifactStore } from './artifact-store.js'
import {
  isResizableKind,
  MediaResizer,
  parseWidth,
  type ResizeFn,
} from './delivery-media-resize.js'

export const DELIVERY_MEDIA_PREFIX = 'media'

export interface DeliveryMediaPlaneDeps {
  readonly index: NcDeliveryIndex
  readonly store: Pick<NcArtifactStore, 'read' | 'stat'>
  readonly logger: IScopedLogger
  /** The resize itself; the default is sharp. A seam for a spec that counts resizes. */
  readonly resize?: ResizeFn
}

export function headerOf(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  return value === undefined || value.length === 0 ? null : value
}

/** The verified user the hub wrote, and the device the credential is bound to, if any. */
export function callerOfRequest(req: IncomingMessage): {
  readonly userId: string
  readonly deviceId?: number
} | null {
  const raw = headerOf(req, CALLER_USER_ID_HEADER)
  if (raw === null) return null
  let userId: string
  try {
    userId = decodeURIComponent(raw)
  } catch {
    return null
  }
  if (userId === '') return null
  const binding = Number(headerOf(req, CALLER_DEVICE_BINDING_HEADER))
  return Number.isInteger(binding) && headerOf(req, CALLER_DEVICE_BINDING_HEADER) !== null
    ? { userId, deviceId: binding }
    : { userId }
}

export function answerJson(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(text)),
    'cache-control': 'no-store',
  })
  res.end(text)
}

export function segmentsOf(url: string | undefined): readonly string[] {
  const [path = ''] = (url ?? '').split('?')
  return path
    .split('/')
    .filter((part) => part.length > 0)
    .map((part) => decodeURIComponent(part))
}

export function createDeliveryMediaHandler(deps: DeliveryMediaPlaneDeps): DataPlaneHandler {
  const resizer = new MediaResizer(deps.resize)
  return async (req, res) => {
    try {
      const head = req.method === 'HEAD'
      if (req.method !== 'GET' && !head) {
        return answerJson(res, 405, { reason: 'method-not-allowed' })
      }
      const [rawDelivery, kind, n] = segmentsOf(req.url)
      const deliveryId = rawDelivery === undefined ? undefined : deliveryIdOfSegment(rawDelivery)
      if (deliveryId === undefined || kind === undefined) {
        return answerJson(res, 404, { reason: 'no-such-media' })
      }
      const caller = callerOfRequest(req)
      if (caller === null) return answerJson(res, 401, { reason: 'no-caller' })
      const found = deps.index.lookup(deliveryId, caller.userId)
      // The credential's device; failing that the camera the delivery is about, when known.
      const knownCamera = found.ok ? found.record.cameraDeviceId : found.cameraDeviceId
      const taggedDevice = caller.deviceId ?? knownCamera
      const tags = taggedDevice === undefined ? undefined : { deviceId: taggedDevice }
      const refuse = (reason: string, status: number): void => {
        deps.logger.info('delivery media refused', {
          ...(tags === undefined ? {} : { tags }),
          meta: {
            reason,
            deliveryId,
            userId: caller.userId,
            ...(knownCamera === undefined ? {} : { cameraDeviceId: knownCamera }),
          },
        })
        // A stranger is told what an unknown id is told: the distinct reason stays in the log.
        answerJson(res, reason === 'not-owner' ? 404 : status, {
          reason: reason === 'not-owner' ? 'unknown' : reason,
        })
      }
      if (!found.ok) return refuse(found.reason, 404)
      const item = NcDeliveryIndex.mediaOf(found.record, kind, n)
      if (item === null) return refuse('no-such-media', 404)
      const width = parseWidth(req.url)
      if (width.kind === 'invalid') return refuse('invalid-width', 400)
      const resizing = width.kind === 'width' && isResizableKind(kind)
      // A plain HEAD never reads the file: the shelf says its size and type.
      if (head && !resizing) {
        const stat = await deps.store.stat(item.artifactId)
        if (stat === null) return refuse('expired', 404)
        res.writeHead(200, {
          'content-type': stat.mime,
          'content-length': String(stat.bytes),
          'cache-control': 'private, no-store',
        })
        res.end()
        return
      }
      const bytes = await deps.store.read(item.artifactId)
      // The shelf drops scratch artifacts after its own window: that is the delivery's media
      // having expired, not a missing route.
      if (bytes === null) return refuse('expired', 404)
      let body: { readonly bytes: Buffer; readonly mime: string } = bytes
      if (width.kind === 'width' && resizing) {
        const known = resizer.cached(item.artifactId, width.px)
        if (known?.kind === 'resized') {
          body = known.media
        } else if (known === undefined) {
          const outcome = await resizer.derive(item.artifactId, bytes.bytes, bytes.mime, width.px)
          if (outcome.kind === 'resized') {
            body = outcome.media
          } else if (outcome.kind === 'failed') {
            // The original is served rather than nothing, and the miss is on the record.
            deps.logger.warn('delivery media resize failed: serving the original', {
              ...(tags === undefined ? {} : { tags }),
              meta: { deliveryId, kind, width: width.px, error: outcome.error },
            })
          }
        }
      }
      res.writeHead(200, {
        'content-type': body.mime,
        'content-length': String(body.bytes.byteLength),
        'cache-control': 'private, no-store',
      })
      res.end(head ? undefined : body.bytes)
    } catch (err: unknown) {
      deps.logger.warn('delivery media plane failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answerJson(res, 500, { reason: 'failed' })
    }
  }
}
