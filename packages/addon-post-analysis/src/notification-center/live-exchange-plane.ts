/**
 * `GET live/<dlv>` and `GET controls/<dlv>` — a phone opens what its push named with its device
 * credential (planning#1285 S3, #1438, #1439). There is no pass any more: the credential IS the
 * session, and the delivery index says who the delivery was addressed to and which camera it is
 * about.
 *
 * `live/<dlv>` answers `{deviceId, talk, token, expiresAt, embedUrl, hubBase}` (and, for a rule
 * whose transport is `hls`, `liveTransport: 'hls'` and `hls: {sessionPath, profile}`; `embedUrl` is
 * kept either way as the fallback). `token` is the stateless live-view token of ONE camera, ten
 * minutes, minted by `live-view-link.mint`.
 *
 * `controls/<dlv>` answers `{deviceId, items, listedAt, version}`: the camera's linked devices and
 * actions for the recipient (`cameraControls.listFor`), with the state-free `version` the push
 * carried (`controls/<dlv>#<version>`). Running a control is `cameraControls.run` under the same
 * credential, not a route here.
 *
 * A delivery about several cameras has one live view per camera (D1321): `live/<dlv>` is the first
 * and `live/<dlv>/2` the second, among the cameras the delivery offered to THIS caller. Each is
 * minted for its own camera, so the right to see it is judged on that camera, at that moment. An
 * ordinal the caller was not offered is `unknown`. `controls/<dlv>` is always the delivery's camera.
 *
 * `embedUrl` carries `live=hub` when the CALLING device chose the hub's protocol (planning#1756);
 * a choice that cannot be read adds nothing.
 *
 * The path names the delivery by its opaque `dlv_` reference only (planning#1404): the camera is
 * resolved from the index, never spelled in the path, and any other segment (an old
 * `live/<camera>/<id>` form, a bare id) is refused `unknown`. The hub's gate has already answered
 * the typed 401 (`revoked` | `rotated` | `expired` | `scope`); this adds `no-caller` 401,
 * `not-owner` answered 404 `unknown`, `unknown` 404, `expired` 404 `{reason: 'expired'}` (the
 * delivery index no longer holds it: 24 h from the last registration, persisted across a restart),
 * `camera-gone` | `camera-disabled` 409, `no-access` 403 (the recipient may control nothing), and
 * 503 for an unreadable precondition or a missing public endpoint. A refusal is logged with the
 * camera as `deviceId`. Not one-shot: the phone may reopen the view in the window.
 */
import {
  type CameraControlsListForResult,
  type DataPlaneHandler,
  type IScopedLogger,
  isDeliveryRef,
  LIVE_HLS_DEFAULT_PROFILE,
  type LiveProtocolDefault,
  type LiveViewMintInput,
  type LiveViewMintResult,
  liveHlsSessionPath,
  type PersonalDeviceLiveProtocol,
} from '@dominevo/types'
import type { DeliveryRecord, NcDeliveryIndex } from './delivery-index.js'
import { buildLiveEmbedUrl } from './live-view-embed.js'
import { answerJson, callerOfRequest, segmentsOf } from './plane-http.js'

export const LIVE_EXCHANGE_PREFIX = 'live'

/** What the exchange needs from the hub. */
export interface NcLiveExchangePorts {
  /** The camera as it is NOW. */
  readonly camera: (deviceId: number) => Promise<'ok' | 'camera-gone' | 'camera-disabled'>
  /** The `publicEndpoint` base, or null when the hub has no public address now. */
  readonly publicBase: () => Promise<string | null>
  /** `live-view-link.mint`. */
  readonly mint: (input: LiveViewMintInput) => Promise<LiveViewMintResult>
  /** `camera-controls.listFor`: the camera's controls as the recipient sees them, with their version. */
  readonly listControls: (deviceId: number, userId: string) => Promise<CameraControlsListForResult>
  /** `personal-device-app.getLiveProtocol` of the calling device. */
  readonly liveProtocol: (deviceId: number) => Promise<PersonalDeviceLiveProtocol>
  /** `stream-broker.getLiveProtocolDefault`: what a device that chose `auto` gets. */
  readonly liveProtocolDefault: () => Promise<LiveProtocolDefault>
}

/**
 * The path a live attachment travels as: `live/<dlv>` for the first camera, the form every app
 * reads, and `live/<dlv>/<n>` for the n-th (D1321). It never spells a camera id.
 */
export function livePathOf(deliveryRef: string, ordinal = 1): string {
  const path = `${LIVE_EXCHANGE_PREFIX}/${deliveryRef}`
  return ordinal <= 1 ? path : `${path}/${String(ordinal)}`
}

/** The segment after the reference: none is the first camera, `2` to `9` the n-th. */
const LIVE_ORDINAL = /^[2-9]$/

/** The camera a path names of a delivery, among those offered to THIS caller; undefined for none. */
function cameraOfPath(
  record: DeliveryRecord,
  userId: string,
  ordinal: string | undefined,
  controls: boolean,
): number | undefined {
  if (controls) return record.cameraDeviceId
  const offered =
    record.liveCameras !== undefined && Object.hasOwn(record.liveCameras, userId)
      ? record.liveCameras[userId]
      : undefined
  if (ordinal === undefined) return offered?.[0] ?? record.cameraDeviceId
  return offered?.[Number(ordinal) - 1]
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export const CONTROLS_EXCHANGE_PREFIX = 'controls'

/**
 * The path a controls attachment travels as: `controls/<dlv>#<version>`. The version is the
 * state-free hash of the list the push was built against (`cameraControls.listFor`); a phone that
 * holds the same version has nothing to refetch. Absent when the version could not be read.
 */
export function controlsPathOf(deliveryRef: string, version?: string): string {
  const path = `${CONTROLS_EXCHANGE_PREFIX}/${deliveryRef}`
  return version === undefined ? path : `${path}#${version}`
}

export interface NcExchangeDeps {
  readonly index: NcDeliveryIndex
  readonly ports: NcLiveExchangePorts
  readonly logger: IScopedLogger
  readonly now?: () => number
}

export function createControlsExchangeHandler(deps: NcExchangeDeps): DataPlaneHandler {
  return exchangeHandler('controls', deps)
}

export function createLiveExchangeHandler(deps: NcExchangeDeps): DataPlaneHandler {
  return exchangeHandler('live', deps)
}

function exchangeHandler(mode: 'live' | 'controls', deps: NcExchangeDeps): DataPlaneHandler {
  const controls = mode === 'controls'
  const now = deps.now ?? Date.now
  return async (req, res) => {
    try {
      if (req.method !== 'GET') return answerJson(res, 405, { reason: 'method-not-allowed' })
      const [ref, ordinal, extra] = segmentsOf(req.url)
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
      const ordinalOk = ordinal === undefined || (!controls && LIVE_ORDINAL.test(ordinal))
      if (ref === undefined || !ordinalOk || extra !== undefined || !isDeliveryRef(ref)) {
        return refuse(404, 'unknown')
      }
      const found = deps.index.lookup(ref, caller.userId)
      if (!found.ok) return refuse(404, found.reason, found.cameraDeviceId)
      const cameraId = cameraOfPath(found.record, caller.userId, ordinal, controls)
      // A delivery with no camera (a record that names none, or the device id 0 of a system event)
      // has no live view and no controls to open: unknown, never "device 0".
      if (cameraId === undefined || cameraId <= 0) return refuse(404, 'unknown')
      const tags = { deviceId: cameraId }
      const deliveryId = found.record.deliveryId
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
      if (controls) {
        let listed: CameraControlsListForResult
        try {
          listed = await deps.ports.listControls(cameraId, caller.userId)
        } catch (err: unknown) {
          return refuse(503, 'unavailable', cameraId, { error: messageOf(err) })
        }
        if (listed.status === 'refused') return refuse(403, listed.reason, cameraId)
        deps.logger.info('controls exchanged', {
          tags,
          meta: { deliveryId, userId: caller.userId, items: listed.entries.length },
        })
        return answerJson(res, 200, {
          deviceId: cameraId,
          items: listed.entries,
          listedAt: now(),
          version: listed.version,
        })
      }
      let minted: LiveViewMintResult
      try {
        minted = await deps.ports.mint({
          cameraDeviceId: cameraId,
          subjectUserId: caller.userId,
          talk: true,
        })
      } catch (err: unknown) {
        return refuse(503, 'mint-failed', cameraId, { error: messageOf(err) })
      }
      if (minted.status === 'refused') {
        return refuse(minted.reason === 'no-access' ? 403 : 503, minted.reason, cameraId)
      }
      deps.logger.info('live view exchanged', {
        tags,
        meta: { deliveryId, userId: caller.userId, expiresAt: minted.expiresAt },
      })
      let liveProtocol: LiveProtocolDefault = 'webrtc'
      if (caller.deviceId !== undefined) {
        try {
          const chosen = await deps.ports.liveProtocol(caller.deviceId)
          liveProtocol = chosen === 'auto' ? await deps.ports.liveProtocolDefault() : chosen
        } catch (err: unknown) {
          deps.logger.warn(
            'live view exchanged without the chosen protocol: it could not be read',
            {
              tags: { deviceId: caller.deviceId },
              meta: { error: messageOf(err) },
            },
          )
        }
      }
      const liveTransport = found.record.liveTransport ?? 'webrtc'
      answerJson(res, 200, {
        deviceId: cameraId,
        // Whether the token carries talk-back: the native live view draws a mic only when true.
        talk: minted.talk,
        token: minted.token,
        expiresAt: minted.expiresAt,
        // Always kept, hls or not: a refused HLS session falls back to the WebRTC embed.
        embedUrl: buildLiveEmbedUrl(base, cameraId, liveProtocol),
        hubBase: base,
        liveTransport,
        ...(liveTransport === 'hls'
          ? {
              hls: {
                sessionPath: liveHlsSessionPath(cameraId),
                profile: found.record.liveProfile ?? LIVE_HLS_DEFAULT_PROFILE,
              },
            }
          : {}),
      })
    } catch (err: unknown) {
      deps.logger.warn('live view exchange failed', { meta: { error: messageOf(err) } })
      if (!res.headersSent) answerJson(res, 500, { reason: 'failed' })
    }
  }
}
