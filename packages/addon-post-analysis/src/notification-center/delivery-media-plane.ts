/**
 * `GET media/<deliveryId>/<kind>[/<n>]` — the bytes of one delivery's media for the phone's
 * device credential (planning#1285 S3). The hub's gate has already answered the typed 401
 * (`revoked` | `rotated` | `expired` | `scope`); this adds the delivery's own refusals:
 * `no-caller` 401, `not-owner` answered 404 `unknown` (logged as `not-owner`), `unknown` | `expired` | `no-such-media` 404.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  type IScopedLogger,
} from '@dominevo/types'
import { NcDeliveryIndex } from './delivery-index.js'
import type { NcArtifactStore } from './artifact-store.js'

export const DELIVERY_MEDIA_PREFIX = 'media'

export interface DeliveryMediaPlaneDeps {
  readonly index: NcDeliveryIndex
  readonly store: Pick<NcArtifactStore, 'read'>
  readonly logger: IScopedLogger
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
  return async (req, res) => {
    try {
      if (req.method !== 'GET') return answerJson(res, 405, { reason: 'method-not-allowed' })
      const [deliveryId, kind, n] = segmentsOf(req.url)
      if (deliveryId === undefined || kind === undefined) {
        return answerJson(res, 404, { reason: 'no-such-media' })
      }
      const caller = callerOfRequest(req)
      if (caller === null) return answerJson(res, 401, { reason: 'no-caller' })
      const found = deps.index.lookup(deliveryId, caller.userId)
      const tags = caller.deviceId === undefined ? undefined : { deviceId: caller.deviceId }
      const refuse = (reason: string, status: number): void => {
        deps.logger.info('delivery media refused', {
          ...(tags === undefined ? {} : { tags }),
          meta: { reason, deliveryId, userId: caller.userId },
        })
        // A stranger is told what an unknown id is told: the distinct reason stays in the log.
        answerJson(res, reason === 'not-owner' ? 404 : status, {
          reason: reason === 'not-owner' ? 'unknown' : reason,
        })
      }
      if (!found.ok) return refuse(found.reason, 404)
      const item = NcDeliveryIndex.mediaOf(found.record, kind, n)
      if (item === null) return refuse('no-such-media', 404)
      const bytes = await deps.store.read(item.artifactId)
      // The shelf drops scratch artifacts after its own window: that is the delivery's media
      // having expired, not a missing route.
      if (bytes === null) return refuse('expired', 404)
      res.writeHead(200, {
        'content-type': bytes.mime,
        'content-length': String(bytes.bytes.byteLength),
        'cache-control': 'private, no-store',
      })
      res.end(bytes.bytes)
    } catch (err: unknown) {
      deps.logger.warn('delivery media plane failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answerJson(res, 500, { reason: 'failed' })
    }
  }
}
