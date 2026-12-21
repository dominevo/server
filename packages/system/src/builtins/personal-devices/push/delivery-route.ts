/**
 * `GET push/delivery/<dlv>` — the sealed full payload of a delivery for the phone's
 * device credential (planning#1285 S3). The hub's gate answers the typed 401 (`revoked` |
 * `rotated` | `expired` | `scope`) before this runs; this adds `no-caller` 401, `scope` 403 for a
 * caller that is not a device credential, and `unknown` | `expired` 404 (`not-owner` is answered
 * `unknown` and logged as itself).
 * Only the opaque reference shape is served: any other segment (an old spelled id) is refused
 * `unknown`, never translated. The body is `{ e }`, the same JSON a trimmed push's fetch always returned.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  type IScopedLogger,
  isDeliveryRef,
} from '@dominevo/types'
import type { PushDeliveryStore } from './delivery-store.js'

/** The data-plane prefix; the route is `push/delivery/<dlv>`. */
export const PUSH_DELIVERY_PREFIX = 'push'
export const PUSH_DELIVERY_SEGMENT = 'delivery'

function header(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  return value === undefined || value.length === 0 ? null : value
}

/** The verified user the hub wrote; a header that does not decode is no caller, never a 500. */
function userOf(raw: string): string | null {
  try {
    const user = decodeURIComponent(raw)
    return user === '' ? null : user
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

export function createPushDeliveryHandler(deps: {
  readonly store: PushDeliveryStore
  readonly logger: IScopedLogger
}): DataPlaneHandler {
  return async (req, res) => {
    try {
      const [path = ''] = (req.url ?? '').split('?')
      const [first, deliveryRef, extra] = path
        .split('/')
        .filter((part) => part.length > 0)
        .map((part) => decodeURIComponent(part))
      if (req.method !== 'GET') return answer(res, 405, { reason: 'method-not-allowed' })
      if (first !== PUSH_DELIVERY_SEGMENT || deliveryRef === undefined || extra !== undefined) {
        return answer(res, 404, { reason: 'unknown' })
      }
      const rawUser = header(req, CALLER_USER_ID_HEADER)
      const rawBinding = header(req, CALLER_DEVICE_BINDING_HEADER)
      if (rawUser === null) return answer(res, 401, { reason: 'no-caller' })
      const userId = userOf(rawUser)
      if (userId === null) return answer(res, 401, { reason: 'no-caller' })
      const deviceId = Number(rawBinding)
      if (rawBinding === null || !Number.isInteger(deviceId)) {
        deps.logger.info('push delivery refused: not a device credential', {
          meta: { reason: 'scope', ref: deliveryRef, userId },
        })
        return answer(res, 403, { reason: 'scope' })
      }
      if (!isDeliveryRef(deliveryRef)) {
        deps.logger.info('push delivery refused', {
          tags: { deviceId },
          meta: { reason: 'not-a-reference', userId },
        })
        return answer(res, 404, { reason: 'unknown' })
      }
      const taken = deps.store.take({ deliveryRef, deviceId, userId })
      if (taken.kind === 'miss') {
        deps.logger.info('push delivery refused', {
          tags: { deviceId },
          meta: { reason: taken.reason, ref: deliveryRef, userId },
        })
        // A stranger is told what an unknown id is told; the distinct reason stays in the log.
        return answer(res, 404, { reason: taken.reason === 'not-owner' ? 'unknown' : taken.reason })
      }
      deps.logger.info('push delivery fetched', { tags: { deviceId }, meta: { ref: deliveryRef } })
      answer(res, 200, { e: taken.sealed })
    } catch (err: unknown) {
      deps.logger.warn('push delivery route failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answer(res, 500, { reason: 'failed' })
    }
  }
}
