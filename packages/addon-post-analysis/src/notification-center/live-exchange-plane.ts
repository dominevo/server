/**
 * `POST live/<dlv>` — a phone opens the live view its push named, with its
 * device credential (planning#1285 S3). It replaces the one-shot signed exchange link: the
 * delivery index says who the delivery was addressed to and which camera it is about, and the
 * exchange answers the same JSON the signed route did (`embedUrl`, `shareToken`, `expiresAt`,
 * `hubBase`, `deviceId`). It also names the rule's live transport (planning#1359): `liveTransport`
 * (`webrtc` | `hls`) and, for `hls` only, `hls: {sessionPath, profile}`; `embedUrl` is kept either way
 * as the fallback.
 *
 * The path names the delivery by its opaque `dlv_` reference only (planning#1404): the
 * camera is resolved from the index, never spelled in the path, and any other segment (an old
 * `live/<camera>/<id>` form, a bare id) is refused `unknown`. The hub's gate has already answered the typed 401 (`revoked` | `rotated` | `expired` |
 * `scope`); this adds `no-caller` 401, `not-owner` answered 404 `unknown`, `unknown` 404, `expired` 404 `{reason: 'expired'}`
 * (the delivery index no longer holds it: one rule for the attachments, the live view and the
 * controls pass, 24 h from the last registration, and it survives a restart because the index is
 * persisted), `camera-gone` | `camera-disabled` 409, and 503 for an unreadable
 * precondition or a missing public endpoint. A refusal is logged with the camera as `deviceId`.
 * Unlike the grant it replaces it is not one-shot: the phone may reopen the view in the window.
 */
import {
  LIVE_HLS_DEFAULT_PROFILE,
  isDeliveryRef,
  liveHlsSessionPath,
  type DataPlaneHandler,
  type IScopedLogger,
  type LiveViewMintInput,
  type LiveViewMintResult,
} from '@dominevo/types'
import type { NcDeliveryIndex } from './delivery-index.js'
import { answerJson, callerOfRequest, segmentsOf } from './plane-http.js'
import { buildLiveEmbedUrl } from './live-view-embed.js'

export const LIVE_EXCHANGE_PREFIX = 'live'

/** What the exchange needs from the hub. */
export interface NcLiveExchangePorts {
  /** The camera as it is NOW. */
  readonly camera: (deviceId: number) => Promise<'ok' | 'camera-gone' | 'camera-disabled'>
  /** The `publicEndpoint` base, or null when the hub has no public address now. */
  readonly publicBase: () => Promise<string | null>
  /** `live-view-link.mint`. */
  readonly mint: (input: LiveViewMintInput) => Promise<LiveViewMintResult>
}

/** The path a live attachment travels as: `live/<dlv>`. */
export function livePathOf(deliveryRef: string): string {
  return `${LIVE_EXCHANGE_PREFIX}/${deliveryRef}`
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export const CONTROLS_EXCHANGE_PREFIX = 'controls'

/** The path a controls attachment travels as: `controls/<dlv>`. */
export function controlsPathOf(deliveryRef: string): string {
  return `${CONTROLS_EXCHANGE_PREFIX}/${deliveryRef}`
}

export interface NcExchangeDeps {
  readonly index: NcDeliveryIndex
  readonly ports: NcLiveExchangePorts
  readonly logger: IScopedLogger
}

/**
 * `POST controls/<dlv>` — the same exchange for the camera's LINKED DEVICES.
 * It mints a `controls-view` pass (`cameraControls.list` / `run` for that camera only: no
 * stream, no talk-back) and is good for the delivery index lifetime (24 h), not the live
 * window, so a notification opened the next morning still lists its devices. The owner,
 * unknown and camera checks are the live route's; the caller's own permissions still apply
 * (the mint refuses a recipient who cannot control the camera).
 */
export function createControlsExchangeHandler(deps: NcExchangeDeps): DataPlaneHandler {
  return exchangeHandler('controls', deps)
}

export function createLiveExchangeHandler(deps: NcExchangeDeps): DataPlaneHandler {
  return exchangeHandler('live', deps)
}

function exchangeHandler(mode: 'live' | 'controls', deps: NcExchangeDeps): DataPlaneHandler {
  const controls = mode === 'controls'
  return async (req, res) => {
    try {
      if (req.method !== 'POST') return answerJson(res, 405, { reason: 'method-not-allowed' })
      const [ref, extra] = segmentsOf(req.url)
      const caller = callerOfRequest(req)
      if (caller === null) return answerJson(res, 401, { reason: 'no-caller' })
      const refuse = (
        status: number,
        reason: string,
        cameraDeviceId?: number,
        detail?: Record<string, unknown>,
      ): void => {
        deps.logger.info(controls ? 'controls exchange refused' : 'live view exchange refused', {
          ...(cameraDeviceId === undefined ? {} : { tags: { deviceId: cameraDeviceId } }),
          meta: { reason, ref: ref ?? null, userId: caller.userId, ...detail },
        })
        // A stranger is told what an unknown id is told: the distinct reason stays in the log.
        answerJson(res, reason === 'not-owner' ? 404 : status, {
          reason: reason === 'not-owner' ? 'unknown' : reason,
        })
      }
      // Only the reference shape is served: an old path form is not translated, it is refused.
      if (ref === undefined || extra !== undefined || !isDeliveryRef(ref)) {
        return refuse(404, 'unknown')
      }
      const found = deps.index.lookup(ref, caller.userId)
      if (!found.ok) return refuse(404, found.reason, found.cameraDeviceId)
      const cameraId = found.record.cameraDeviceId
      // A delivery with no camera has no live view and no controls to open.
      if (cameraId === undefined) return refuse(404, 'unknown')
      const tags = { deviceId: cameraId }
      const deliveryId = found.record.deliveryId
      // Live view and controls pass live exactly as long as the delivery index holds the delivery.
      // A failed read is unknown, never "gone" (D315): the phone may retry.
      let camera: Awaited<ReturnType<NcLiveExchangePorts['camera']>>
      let base: string | null
      try {
        camera = await deps.ports.camera(cameraId)
        base = controls ? '' : await deps.ports.publicBase()
      } catch (err: unknown) {
        return refuse(503, 'unavailable', cameraId, { error: messageOf(err) })
      }
      if (camera !== 'ok') return refuse(409, camera, cameraId)
      if (base === null) return refuse(503, 'no-public-endpoint', cameraId)
      let minted: LiveViewMintResult
      try {
        minted = await deps.ports.mint({
          cameraDeviceId: cameraId,
          subjectUserId: caller.userId,
          talk: !controls,
          ...(controls ? { controlsOnly: true } : {}),
        })
      } catch (err: unknown) {
        return refuse(503, 'mint-failed', cameraId, { error: messageOf(err) })
      }
      if (minted.status === 'refused') {
        return refuse(minted.reason === 'no-access' ? 403 : 503, minted.reason, cameraId)
      }
      deps.logger.info(controls ? 'controls exchanged' : 'live view exchanged', {
        tags,
        meta: { deliveryId, userId: caller.userId, expiresAt: minted.expiresAt },
      })
      if (controls) {
        return answerJson(res, 200, {
          shareToken: minted.shareToken,
          expiresAt: minted.expiresAt,
          deviceId: cameraId,
        })
      }
      const liveTransport = found.record.liveTransport ?? 'webrtc'
      answerJson(res, 200, {
        // Always kept, hls or not: a refused HLS session falls back to the WebRTC embed.
        embedUrl: buildLiveEmbedUrl(base, cameraId),
        liveTransport,
        ...(liveTransport === 'hls'
          ? {
              hls: {
                sessionPath: liveHlsSessionPath(cameraId),
                profile: found.record.liveProfile ?? LIVE_HLS_DEFAULT_PROFILE,
              },
            }
          : {}),
        shareToken: minted.shareToken,
        expiresAt: minted.expiresAt,
        hubBase: base,
        deviceId: cameraId,
        // Whether the pass carries talk-back: the native live view draws a mic only when true.
        talk: minted.talk,
      })
    } catch (err: unknown) {
      deps.logger.warn('live view exchange failed', { meta: { error: messageOf(err) } })
      if (!res.headersSent) answerJson(res, 500, { reason: 'failed' })
    }
  }
}
