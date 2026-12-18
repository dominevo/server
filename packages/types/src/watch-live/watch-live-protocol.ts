/**
 * The watch live-image protocol (planning#1282 P3): a gated JPEG long-poll that gives a watch,
 * a widget or a phone a LIVE picture of one camera without a media session.
 *
 * ```
 * POST   /addon/stream-broker/live/<deviceId>/session   {w, fps, slot?, intent?, client}  -> WatchLiveSession
 * GET    /addon/stream-broker/live/<deviceId>/frame?sid=<sid>[&after=<seq>]                -> image/jpeg | 204
 * PATCH  /addon/stream-broker/live/<deviceId>/session?sid=<sid>   {w?, fps?, slot?}        -> WatchLiveSession
 * DELETE /addon/stream-broker/live/<deviceId>/session?sid=<sid>                            -> 204
 * ```
 *
 * The credential is the `Authorization: Bearer` header, never the query. The hub runs the WebRTC
 * live-view check per request (`deviceGate: 'live-media'`), so a credential that may not watch a
 * camera over WebRTC gets neither session nor picture.
 *
 * - `GET` without `after` answers the LATEST picture at once. With `after` it waits up to
 *   `pollMs` for a newer one and otherwise answers a `204` keepalive that carries the unchanged
 *   `X-Frame-Seq`. A newer poll on the same sid supersedes the parked one (the parked one is
 *   answered `204`). Every response is `Cache-Control: no-store`.
 * - A session is closed by the server after `keepaliveMs` without a request (`DELETE` is best
 *   effort); a `GET` on a closed or unknown sid is `410 session-gone`: open a new one.
 * - Every refusal is a JSON body ({@link WatchLiveRefusal}) plus `X-Live-Refusal: <reason>`; a
 *   `429` or `503` always carries `Retry-After` (seconds).
 * - A sleeping battery camera is woken ONLY by a session opened with `intent: 'play'`.
 */
import { z } from 'zod'

import { CamProfileSchema } from '../capabilities/schemas/streaming-shared.js'

/** The plane the protocol is served on: `/addon/<broker>/live/...`. */
export const WATCH_LIVE_PLANE_PREFIX = 'live'

/** Picture widths a session may name (px). A request is snapped UP to the next, capped at the last. */
export const WATCH_LIVE_WIDTHS: readonly number[] = [240, 320, 480]
/** Frame rates a session may name. A request is snapped DOWN to the next preset. */
export const WATCH_LIVE_FPS_PRESETS: readonly number[] = [1, 2, 4]
/** The highest rate a request may name before it is snapped (planning#1282, operator D5). */
export const WATCH_LIVE_MAX_FPS = 5
export const WATCH_LIVE_DEFAULT_WIDTH = 320
export const WATCH_LIVE_DEFAULT_FPS = 2

/** The server closes a session this long after its last request. */
export const WATCH_LIVE_KEEPALIVE_MS = 15_000
/** How long one `GET` with `after` waits for a newer picture. */
export const WATCH_LIVE_POLL_MS = 8_000

/**
 * Why a session is opened: `play` is the viewer's explicit Live tap and may wake a sleeping
 * battery camera (the WebRTC rule); `glance` (a grid, a list, a complication) never wakes.
 */
export const WatchLiveIntentSchema = z.enum(['play', 'glance'])
export type WatchLiveIntent = z.infer<typeof WatchLiveIntentSchema>

export const WatchLiveSessionRequestSchema = z.object({
  w: z.number().int().min(1).max(4096).default(WATCH_LIVE_DEFAULT_WIDTH),
  fps: z.number().int().min(1).max(WATCH_LIVE_MAX_FPS).default(WATCH_LIVE_DEFAULT_FPS),
  /** Which slot feeds the picture. `low` by default: a watch never needs the big one. */
  slot: CamProfileSchema.default('low'),
  intent: WatchLiveIntentSchema.default('glance'),
  /**
   * Who is watching (`watch`, `widget`, `phone`, a device name). A new session of the same
   * client on the same camera supersedes the previous one; it is also what logs name.
   */
  client: z.string().min(1).max(64),
})
export type WatchLiveSessionRequest = z.infer<typeof WatchLiveSessionRequestSchema>

export const WatchLiveRenegotiationSchema = z.object({
  w: z.number().int().min(1).max(4096).optional(),
  fps: z.number().int().min(1).max(WATCH_LIVE_MAX_FPS).optional(),
  slot: CamProfileSchema.optional(),
})
export type WatchLiveRenegotiation = z.infer<typeof WatchLiveRenegotiationSchema>

export const WatchLiveLadderSchema = z.object({
  widths: z.array(z.number().int().positive()),
  fps: z.array(z.number().int().positive()),
})
export type WatchLiveLadder = z.infer<typeof WatchLiveLadderSchema>

/** The plane the camera's audio is served on: `/addon/<broker>/live-audio/...` (public tier, the token is the credential). */
export const WATCH_LIVE_AUDIO_PLANE_PREFIX = 'live-audio'
/** Target length of one audio segment, ms. The playlist's `TARGETDURATION` is its ceiling in seconds. */
export const WATCH_LIVE_AUDIO_SEGMENT_MS = 1_000
/** Segments the sliding playlist window holds. */
export const WATCH_LIVE_AUDIO_WINDOW_SEGMENTS = 5

/** Present on a session only when the camera has an audio track this node can serve. */
export const WatchLiveAudioSchema = z.object({
  /** Root-absolute HLS audio-only playlist; the token inside it is the credential and dies with the session. */
  url: z.string().min(1),
})
export type WatchLiveAudio = z.infer<typeof WatchLiveAudioSchema>

export const WatchLiveSessionSchema = z.object({
  sid: z.string().min(1),
  /** The width the session is served at (the request snapped to the ladder). */
  w: z.number().int().positive(),
  fps: z.number().int().positive(),
  slot: CamProfileSchema,
  ladder: WatchLiveLadderSchema,
  keepaliveMs: z.number().int().positive(),
  pollMs: z.number().int().positive(),
  /** Optional canonical first image path; a client may simply `GET /frame` without `after`. */
  poster: z.string().optional(),
  /** ABSENT when the camera has no audio (or it is not served from this node): never a URL that 404s. */
  audio: WatchLiveAudioSchema.optional(),
  /**
   * The camera can be talked to (an `intercom` binding — the rule the talk plane refuses by,
   * `hasIntercomBinding`). A client draws a mic only when true; a failed read is false.
   */
  talk: z.boolean(),
})
export type WatchLiveSession = z.infer<typeof WatchLiveSessionSchema>

/** The wire reasons of a refusal, as the viewer must act on them. */
export const WATCH_LIVE_REFUSAL_REASONS = [
  // 401 — the credential. revoked | scope | invalid | expired: pair again. rotated: retry once with the newer token the last rotation returned (pair again if there is none).
  'revoked',
  'scope',
  'invalid',
  'expired',
  'rotated',
  // 404 — not allowed to watch it, or no such camera (one answer for both).
  'not-found',
  // 410 — the session is gone (idle-expired, closed, superseded or unknown): open a new one.
  'session-gone',
  // 429
  'rate-limited',
  // 503
  'battery-asleep',
  'battery-unavailable',
  'source-unavailable',
  'producer-failed',
  'capacity',
  // 400
  'bad-request',
] as const
export const WatchLiveRefusalReasonSchema = z.enum(WATCH_LIVE_REFUSAL_REASONS)
export type WatchLiveRefusalReason = z.infer<typeof WatchLiveRefusalReasonSchema>

export const WatchLiveRefusalSchema = z.object({
  reason: WatchLiveRefusalReasonSchema,
  /** `battery-asleep` only: a session opened with `intent: 'play'` would wake it. */
  wakeable: z.boolean().optional(),
  /** Seconds, mirrors `Retry-After`. */
  retryAfterS: z.number().int().positive().optional(),
})
export type WatchLiveRefusal = z.infer<typeof WatchLiveRefusalSchema>

/** Response headers of the protocol. Timestamps are integer epoch milliseconds. */
export const WATCH_LIVE_HEADERS = {
  seq: 'x-frame-seq',
  capturedAt: 'x-frame-captured-at',
  serverNow: 'x-server-now',
  width: 'x-frame-width',
  fps: 'x-frame-fps',
  refusal: 'x-live-refusal',
} as const

export const WATCH_LIVE_LADDER: WatchLiveLadder = {
  widths: [...WATCH_LIVE_WIDTHS],
  fps: [...WATCH_LIVE_FPS_PRESETS],
}

/** The ladder width at or above `width`, or the top rung. */
export function snapWatchLiveWidth(width: number): number {
  const rung = WATCH_LIVE_WIDTHS.find((candidate) => candidate >= width)
  return rung ?? WATCH_LIVE_WIDTHS[WATCH_LIVE_WIDTHS.length - 1] ?? WATCH_LIVE_DEFAULT_WIDTH
}

/** The highest preset at or below `fps` (and never above the maximum), or the lowest preset. */
export function snapWatchLiveFps(fps: number): number {
  const bounded = Math.min(WATCH_LIVE_MAX_FPS, fps)
  let best: number = WATCH_LIVE_FPS_PRESETS[0] ?? WATCH_LIVE_DEFAULT_FPS
  for (const preset of WATCH_LIVE_FPS_PRESETS) if (preset <= bounded) best = preset
  return best
}

/**
 * The device a live-media request names: the first path segment after the plane's prefix
 * (`/<deviceId>`, `/<deviceId>.jpg`, `/<deviceId>/session`). ONE parser, read by the hub's gate
 * and by the plane's handler, so the camera that was authorised is the camera that is served.
 */
export function liveMediaDeviceIdOfPath(rest: string): number | null {
  const match = /^\/([1-9]\d{0,9})(?:\.jpg)?(?:\/|$)/.exec(rest)
  const digits = match?.[1]
  if (digits === undefined) return null
  const id = Number.parseInt(digits, 10)
  return Number.isSafeInteger(id) ? id : null
}

export type WatchLiveResource = 'session' | 'frame'

export interface WatchLivePath {
  readonly deviceId: number
  readonly resource: WatchLiveResource
}

/** `/<deviceId>/session` or `/<deviceId>/frame`, nothing else. */
export function parseWatchLivePath(rest: string): WatchLivePath | null {
  const deviceId = liveMediaDeviceIdOfPath(rest)
  if (deviceId === null) return null
  const tail = rest.slice(`/${String(deviceId)}`.length)
  if (tail === '/session') return { deviceId, resource: 'session' }
  if (tail === '/frame') return { deviceId, resource: 'frame' }
  return null
}

export type WatchLiveAudioResource = 'playlist' | 'segment'

export interface WatchLiveAudioPath {
  readonly deviceId: number
  readonly token: string
  readonly resource: WatchLiveAudioResource
  /** `segment` only: the media sequence number. */
  readonly seq: number | null
}

/** `/<deviceId>/<token>/index.m3u8` or `/<deviceId>/<token>/seg-<seq>.aac`, nothing else. */
export function parseWatchLiveAudioPath(rest: string): WatchLiveAudioPath | null {
  const match =
    /^\/([1-9]\d{0,9})\/([A-Za-z0-9_-]{32,64})\/(?:(index\.m3u8)|seg-(\d{1,12})\.aac)$/.exec(rest)
  const digits = match?.[1]
  const token = match?.[2]
  if (digits === undefined || token === undefined) return null
  const deviceId = Number.parseInt(digits, 10)
  if (!Number.isSafeInteger(deviceId)) return null
  if (match?.[3] !== undefined) return { deviceId, token, resource: 'playlist', seq: null }
  const seq = Number.parseInt(match?.[4] ?? '', 10)
  return Number.isSafeInteger(seq) ? { deviceId, token, resource: 'segment', seq } : null
}
