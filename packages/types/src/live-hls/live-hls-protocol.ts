/**
 * The LL-HLS live protocol (planning#1359): a camera's live video as low-latency HLS, a transport
 * parallel to WebRTC. One remux per camera and stream is shared by every viewer.
 *
 * The planes are served by the stream-broker addon (`stream-broker/live-hls/live-hls-plane.ts`);
 * a camera held by another node is refused by name until the cross-node relay lands.
 *
 * ```
 * POST   /addon/stream-broker/live-hls/<deviceId>/session   {profile?, intent, client}   -> LiveHlsSession
 * PATCH  /addon/stream-broker/live-hls/<deviceId>/session?sid=<sid>                       -> LiveHlsSession   (keepalive)
 * DELETE /addon/stream-broker/live-hls/<deviceId>/session?sid=<sid>                       -> 204
 *
 * GET    /addon/stream-broker/live-hls-media/<deviceId>/<token>/index.m3u8[?_HLS_msn&_HLS_part]
 * GET    /addon/stream-broker/live-hls-media/<deviceId>/<token>/init.mp4
 * GET    /addon/stream-broker/live-hls-media/<deviceId>/<token>/part-<msn>.<n>.m4s
 * GET    /addon/stream-broker/live-hls-media/<deviceId>/<token>/seg-<msn>.m4s
 * ```
 *
 * The session plane is GATED like the watch live-image plane (`deviceGate: 'live-media'`, the
 * `Authorization: Bearer` header): a credential that may not watch a camera over WebRTC gets no
 * session. The media plane is PUBLIC and its credential is the token inside the path (at least 192
 * bits): it dies with the session, and a media fetch never extends it — only `PATCH` does.
 *
 * Every refusal is the watch plane's ({@link WatchLiveRefusal}, same wire reasons, same
 * `X-Live-Refusal` header): a client that already speaks the one speaks both.
 */
import { z } from 'zod'

import type { AddonDataPlaneServeOptions } from '../interfaces/addon-data-plane.js'
import { CamProfileSchema } from '../capabilities/schemas/streaming-shared.js'
import {
  WatchLiveIntentSchema,
  WatchLiveRefusalReasonSchema,
  WatchLiveRefusalSchema,
  liveMediaDeviceIdOfPath,
} from '../watch-live/watch-live-protocol.js'

/** The addon the planes are mounted under: `/addon/<id>/<prefix>/...`. */
export const LIVE_HLS_BROKER_ADDON_ID = 'stream-broker'
/** The gated session plane. */
export const LIVE_HLS_PLANE_PREFIX = 'live-hls'
/** The public media plane (the token is the credential). */
export const LIVE_HLS_MEDIA_PLANE_PREFIX = 'live-hls-media'

/**
 * How the stream-broker serves the gated session plane. One constant, read by the broker AND by
 * the hub-side gate spec, so the two cannot drift: the plane is `viewer` access with device
 * credentials admitted and the per-request live-media device gate. `share: ['grid-view']` is what
 * admits the notification's live-view token (a `grid-view` share grant over ONE camera, minted by
 * `live-view-link.mint`): without it the hub refuses that token here (403 `Share token not
 * accepted here`). The device gate still asks `webrtcSession.createSession` of the grant, so a
 * camera outside it is refused.
 */
export const LIVE_HLS_SESSION_PLANE: Pick<
  AddonDataPlaneServeOptions,
  'prefix' | 'access' | 'deviceExtension' | 'deviceGate' | 'share'
> = {
  prefix: LIVE_HLS_PLANE_PREFIX,
  access: 'viewer',
  deviceExtension: true,
  deviceGate: 'live-media',
  share: ['grid-view'],
}

/** The server closes a session this long after its last `PATCH`. */
export const LIVE_HLS_KEEPALIVE_MS = 15_000
/** Target length of one partial segment (`EXT-X-PART-INF:PART-TARGET`), ms. */
export const LIVE_HLS_PART_TARGET_MS = 250

/**
 * The profile a live view asks for when nobody named one. It is what the notification live
 * embed (`q=auto`, ONE camera on a phone) resolves to today: a tile is `low` until it is
 * enlarged (a short side of 480 CSS px, `wallTileStream` in viewer `embed/src/embed/
 * wall-tile-target.ts`), and a phone's single cell is narrower than that. A rule that names no
 * `liveProfile` therefore keeps the stream it always had.
 */
export const LIVE_HLS_DEFAULT_PROFILE = 'low' as const satisfies z.infer<typeof CamProfileSchema>

export const LiveHlsIntentSchema = WatchLiveIntentSchema
export type LiveHlsIntent = z.infer<typeof LiveHlsIntentSchema>

export const LiveHlsSessionRequestSchema = z.object({
  /** Which stream. Absent = {@link LIVE_HLS_DEFAULT_PROFILE}. */
  profile: CamProfileSchema.optional(),
  /** `play` is an explicit Live tap and may wake a sleeping battery camera; `glance` never does. */
  intent: LiveHlsIntentSchema.default('glance'),
  /** Who is watching (`nce`, `phone`, a device name); what logs name, and the supersede key. */
  client: z.string().min(1).max(64),
})
export type LiveHlsSessionRequest = z.infer<typeof LiveHlsSessionRequestSchema>

export const LiveHlsSessionSchema = z.object({
  sid: z.string().min(1),
  /** Root-absolute media playlist URL; the token inside it is the credential and dies with the session. */
  url: z.string().min(1),
  /** The stream the session is served from (the request, or the default). */
  profile: CamProfileSchema,
  keepaliveMs: z.number().int().positive(),
  partTargetMs: z.number().int().positive(),
})
export type LiveHlsSession = z.infer<typeof LiveHlsSessionSchema>

/** The watch plane's refusal vocabulary, unchanged. */
export const LiveHlsRefusalReasonSchema = WatchLiveRefusalReasonSchema
export type LiveHlsRefusalReason = z.infer<typeof LiveHlsRefusalReasonSchema>
export const LiveHlsRefusalSchema = WatchLiveRefusalSchema
export type LiveHlsRefusal = z.infer<typeof LiveHlsRefusalSchema>

/** `/addon/stream-broker/live-hls/<deviceId>/session` — what the live exchange hands a phone. */
export function liveHlsSessionPath(deviceId: number): string {
  return `/addon/${LIVE_HLS_BROKER_ADDON_ID}/${LIVE_HLS_PLANE_PREFIX}/${String(deviceId)}/session`
}

/** `/<deviceId>/session`, nothing else (the gated plane). */
export function parseLiveHlsSessionPath(rest: string): number | null {
  const deviceId = liveMediaDeviceIdOfPath(rest)
  if (deviceId === null) return null
  return rest === `/${String(deviceId)}/session` ? deviceId : null
}

export type LiveHlsMediaPath =
  | {
      readonly deviceId: number
      readonly token: string
      readonly resource: 'playlist'
    }
  | {
      readonly deviceId: number
      readonly token: string
      readonly resource: 'init'
    }
  | {
      readonly deviceId: number
      readonly token: string
      readonly resource: 'part'
      readonly msn: number
      readonly part: number
    }
  | {
      readonly deviceId: number
      readonly token: string
      readonly resource: 'segment'
      readonly msn: number
    }

const MEDIA_PATH =
  /^\/([1-9]\d{0,9})\/([A-Za-z0-9_-]{32,64})\/(index\.m3u8|init\.mp4|part-(\d{1,12})\.(\d{1,4})\.m4s|seg-(\d{1,12})\.m4s)$/

/**
 * The ONE parser of the public media plane: `/<deviceId>/<token>/index.m3u8`, `init.mp4`,
 * `part-<msn>.<n>.m4s` or `seg-<msn>.m4s`, nothing else (no query, no extra segment). The
 * handler and any test read the path through here, so a name the playlist advertises is a name
 * the plane serves.
 */
export function parseLiveHlsMediaPath(rest: string): LiveHlsMediaPath | null {
  const match = MEDIA_PATH.exec(rest)
  const digits = match?.[1]
  const token = match?.[2]
  const name = match?.[3]
  if (digits === undefined || token === undefined || name === undefined) return null
  const deviceId = Number.parseInt(digits, 10)
  if (!Number.isSafeInteger(deviceId)) return null
  if (name === 'index.m3u8') return { deviceId, token, resource: 'playlist' }
  if (name === 'init.mp4') return { deviceId, token, resource: 'init' }
  const partMsn = match?.[4]
  const partN = match?.[5]
  if (partMsn !== undefined && partN !== undefined) {
    const msn = Number.parseInt(partMsn, 10)
    const part = Number.parseInt(partN, 10)
    return Number.isSafeInteger(msn) ? { deviceId, token, resource: 'part', msn, part } : null
  }
  const segMsn = Number.parseInt(match?.[6] ?? '', 10)
  return Number.isSafeInteger(segMsn) ? { deviceId, token, resource: 'segment', msn: segMsn } : null
}
