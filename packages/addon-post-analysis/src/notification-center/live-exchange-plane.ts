/**
 * `POST live/<cameraId>/<deliveryId>` — a phone opens the live view its push named, with its
 * device credential (planning#1285 S3). It replaces the one-shot signed exchange link: the
 * delivery index says who the delivery was addressed to and which camera it is about, and the
 * exchange answers the same JSON the signed route did (`embedUrl`, `shareToken`, `expiresAt`,
 * `hubBase`, `deviceId`).
 *
 * The hub's gate has already answered the typed 401 (`revoked` | `rotated` | `expired` |
 * `scope`); this adds `no-caller` 401, `not-owner` answered 404 `unknown`, `unknown` 404, `expired` 410 (the
 * delivery is older than {@link LIVE_EXCHANGE_WINDOW_MS}: a stale notification must not open a
 * camera hours later), `camera-gone` | `camera-disabled` 409, and 503 for an unreadable
 * precondition or a missing public endpoint. A refusal is logged with the camera as `deviceId`.
 * Unlike the grant it replaces it is not one-shot: the phone may reopen the view in the window.
 */
import type {
  DataPlaneHandler,
  IScopedLogger,
  LiveViewMintInput,
  LiveViewMintResult,
} from '@dominevo/types'
import type { NcDeliveryIndex } from './delivery-index.js'
import { answerJson, callerOfRequest, segmentsOf } from './delivery-media-plane.js'
import { buildLiveEmbedUrl } from './live-view-embed.js'

export const LIVE_EXCHANGE_PREFIX = 'live'
export const LIVE_EXCHANGE_WINDOW_MS = 30 * 60_000

/** What the exchange needs from the hub. */
export interface NcLiveExchangePorts {
  /** The camera as it is NOW. */
  readonly camera: (deviceId: number) => Promise<'ok' | 'camera-gone' | 'camera-disabled'>
  /** The `publicEndpoint` base, or null when the hub has no public address now. */
  readonly publicBase: () => Promise<string | null>
  /** `live-view-link.mint`. */
  readonly mint: (input: LiveViewMintInput) => Promise<LiveViewMintResult>
}

/** The path a live attachment travels as: `live/<cameraId>/<deliveryId>`. */
export function livePathOf(cameraDeviceId: number, deliveryId: string): string {
  return `${LIVE_EXCHANGE_PREFIX}/${cameraDeviceId}/${deliveryId}`
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function createLiveExchangeHandler(deps: {
  readonly index: NcDeliveryIndex
  readonly ports: NcLiveExchangePorts
  readonly logger: IScopedLogger
}): DataPlaneHandler {
  return async (req, res) => {
    try {
      if (req.method !== 'POST') return answerJson(res, 405, { reason: 'method-not-allowed' })
      const [rawCamera, deliveryId] = segmentsOf(req.url)
      const cameraId = Number(rawCamera)
      if (!Number.isInteger(cameraId) || deliveryId === undefined) {
        return answerJson(res, 404, { reason: 'unknown' })
      }
      const caller = callerOfRequest(req)
      if (caller === null) return answerJson(res, 401, { reason: 'no-caller' })
      const tags = { deviceId: cameraId }
      const refuse = (status: number, reason: string, extra?: Record<string, unknown>): void => {
        deps.logger.info('live view exchange refused', {
          tags,
          meta: { reason, deliveryId, userId: caller.userId, ...extra },
        })
        // A stranger is told what an unknown id is told: the distinct reason stays in the log.
        answerJson(res, reason === 'not-owner' ? 404 : status, {
          reason: reason === 'not-owner' ? 'unknown' : reason,
        })
      }
      const found = deps.index.lookup(deliveryId, caller.userId)
      if (!found.ok) return refuse(404, found.reason)
      if (found.record.cameraDeviceId !== cameraId) return refuse(404, 'unknown')
      if (found.ageMs > LIVE_EXCHANGE_WINDOW_MS) return refuse(410, 'expired')
      // A failed read is unknown, never "gone" (D315): the phone may retry.
      let camera: Awaited<ReturnType<NcLiveExchangePorts['camera']>>
      let base: string | null
      try {
        camera = await deps.ports.camera(cameraId)
        base = await deps.ports.publicBase()
      } catch (err: unknown) {
        return refuse(503, 'unavailable', { error: messageOf(err) })
      }
      if (camera !== 'ok') return refuse(409, camera)
      if (base === null) return refuse(503, 'no-public-endpoint')
      let minted: LiveViewMintResult
      try {
        minted = await deps.ports.mint({
          cameraDeviceId: cameraId,
          subjectUserId: caller.userId,
          talk: true,
        })
      } catch (err: unknown) {
        return refuse(503, 'mint-failed', { error: messageOf(err) })
      }
      if (minted.status === 'refused') {
        return refuse(minted.reason === 'no-access' ? 403 : 503, minted.reason)
      }
      deps.logger.info('live view exchanged', {
        tags,
        meta: { deliveryId, userId: caller.userId, expiresAt: minted.expiresAt },
      })
      answerJson(res, 200, {
        embedUrl: buildLiveEmbedUrl(base, cameraId),
        shareToken: minted.shareToken,
        expiresAt: minted.expiresAt,
        hubBase: base,
        deviceId: cameraId,
      })
    } catch (err: unknown) {
      deps.logger.warn('live view exchange failed', { meta: { error: messageOf(err) } })
      if (!res.headersSent) answerJson(res, 500, { reason: 'failed' })
    }
  }
}
