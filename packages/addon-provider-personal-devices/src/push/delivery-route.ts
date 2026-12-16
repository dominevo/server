/**
 * `GET push/delivery/<deliveryId>` — the sealed full payload of a delivery for the phone's
 * device credential (planning#1285 S3). The hub's gate answers the typed 401 (`revoked` |
 * `rotated` | `expired` | `scope`) before this runs; this adds `no-caller` 401, `scope` 403 for a
 * caller that is not a device credential, `not-owner` 403, and `unknown` | `expired` 404.
 * The body is `{ e }`, the same JSON a trimmed push's fetch always returned.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  type IScopedLogger,
} from '@dominevo/types'
import type { PushDeliveryStore } from './delivery-store.js'

/** The data-plane prefix; the route is `push/delivery/<deliveryId>`. */
export const PUSH_DELIVERY_PREFIX = 'push'
export const PUSH_DELIVERY_SEGMENT = 'delivery'

function header(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  return value === undefined || value.length === 0 ? null : value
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

export function createPushDeliveryHandler(deps: {
  readonly store: PushDeliveryStore
  readonly logger: IScopedLogger
}): DataPlaneHandler {
  return async (req, res) => {
    try {
      const [first, deliveryId, extra] = (req.url ?? '')
        .split('?')[0]!
        .split('/')
        .filter((part) => part.length > 0)
        .map((part) => decodeURIComponent(part))
      if (req.method !== 'GET') return answer(res, 405, { reason: 'method-not-allowed' })
      if (first !== PUSH_DELIVERY_SEGMENT || deliveryId === undefined || extra !== undefined) {
        return answer(res, 404, { reason: 'unknown' })
      }
      const rawUser = header(req, CALLER_USER_ID_HEADER)
      const rawBinding = header(req, CALLER_DEVICE_BINDING_HEADER)
      if (rawUser === null) return answer(res, 401, { reason: 'no-caller' })
      const userId = decodeURIComponent(rawUser)
      const deviceId = Number(rawBinding)
      if (rawBinding === null || !Number.isInteger(deviceId)) {
        deps.logger.info('push delivery refused: not a device credential', {
          meta: { reason: 'scope', deliveryId, userId },
        })
        return answer(res, 403, { reason: 'scope' })
      }
      const taken = deps.store.take({ deliveryId, deviceId, userId })
      if (taken.kind === 'miss') {
        deps.logger.info('push delivery refused', {
          tags: { deviceId },
          meta: { reason: taken.reason, deliveryId, userId },
        })
        return answer(res, taken.reason === 'not-owner' ? 403 : 404, { reason: taken.reason })
      }
      deps.logger.info('push delivery fetched', { tags: { deviceId }, meta: { deliveryId } })
      answer(res, 200, { e: taken.sealed })
    } catch (err: unknown) {
      deps.logger.warn('push delivery route failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answer(res, 500, { reason: 'failed' })
    }
  }
}
