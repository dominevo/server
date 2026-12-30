/**
 * The watch talk protocol (planning#1282 P3e-1): half-duplex push-to-talk from a watch to a
 * camera's speaker through a gated plane on the stream-broker.
 *
 * ```
 * POST   /addon/stream-broker/talk/<deviceId>/session                  -> 201 WatchTalkSession
 * POST   /addon/stream-broker/talk/<deviceId>/audio?sid=<sid>&seq=<n>  -> 204   (raw g711 µ-law body)
 * DELETE /addon/stream-broker/talk/<deviceId>/session?sid=<sid>        -> 204   (idempotent)
 * ```
 *
 * A request that takes `?sid=` also takes it as {@link WATCH_TALK_SESSION_HEADER}, which keeps the
 * id out of the address. Both given and different: `400 bad-request`.
 *
 * The credential is the `Authorization: Bearer` header, never the query. The hub runs the talk
 * check per request (`deviceGate: 'talk'`: `intercom` create on that camera).
 *
 * - One talker per camera. A second watch, another login of the same person, the WebRTC talk-back,
 *   or whoever else talks through the camera is REFUSED `409 busy` (`Retry-After` = seconds until
 *   the holder's hard stop), never superseded. A session belongs to the login that opened it: that
 *   login asking again gets the same session, with its `?sid=` or without one (a lost answer).
 *   A `?sid=` that is over, or not of this login, is `410 session-gone` and opens nothing.
 * - The server ends a session at `maxMs` from its start and `idleMs` after the last audio; the
 *   camera's talk session is ended exactly once per end. Afterwards audio is `410 session-gone`.
 * - `seq` is the client's chunk counter. Two chunks may be in flight, so seq N+1 can arrive
 *   before N: the server orders by seq, holds an out-of-order chunk at most
 *   {@link WATCH_TALK_REORDER_HOLD_MS} for the gap, then pushes what it has. A seq not above the
 *   highest already pushed is dropped (still `204`).
 * - Every refusal is a JSON body ({@link WatchTalkRefusal}) plus `X-Live-Refusal: <reason>` and
 *   `Cache-Control: no-store`. `busy`, `rate-limited` and `capacity` carry `Retry-After`.
 */
import { z } from 'zod'

import { liveMediaDeviceIdOfPath, WATCH_LIVE_REFUSAL_REASONS } from './watch-live-protocol.js'

/** The plane the protocol is served on: `/addon/<broker>/talk/...`. */
export const WATCH_TALK_PLANE_PREFIX = 'talk'

/** The talk session of a request, in place of `?sid=`. */
export const WATCH_TALK_SESSION_HEADER = 'x-dominevo-talk-session'

/** A talk session is ended by the server this long after it began. */
export const WATCH_TALK_MAX_MS = 600_000
/** ... and this long after its last audio chunk (or its start, if none came). */
export const WATCH_TALK_IDLE_MS = 5_000
/** The largest audio body one POST may carry (100 ms of 8 kHz µ-law is 800 B). */
export const WATCH_TALK_CHUNK_MAX_BYTES = 4_000
/** How long a chunk that is AHEAD of the next expected seq waits for the gap to fill. */
export const WATCH_TALK_REORDER_HOLD_MS = 150
/** The wire audio: G.711 µ-law, 8 kHz, mono. */
export const WATCH_TALK_CODEC = 'g711ulaw'
export const WATCH_TALK_SAMPLE_RATE = 8_000

export const WatchTalkSessionSchema = z.object({
  sid: z.string().min(1),
  codec: z.literal(WATCH_TALK_CODEC),
  sampleRate: z.literal(WATCH_TALK_SAMPLE_RATE),
  channels: z.literal(1),
  maxMs: z.number().int().positive(),
  idleMs: z.number().int().positive(),
  chunkMaxBytes: z.number().int().positive(),
})
export type WatchTalkSession = z.infer<typeof WatchTalkSessionSchema>

/** The talk query of an audio POST: the session and the chunk counter. */
export const WatchTalkAudioQuerySchema = z.object({
  sid: z.string().min(1),
  seq: z
    .string()
    .regex(/^\d{1,15}$/)
    .transform((digits) => Number.parseInt(digits, 10)),
})
export type WatchTalkAudioQuery = z.infer<typeof WatchTalkAudioQuerySchema>

/** The talk plane speaks the watch-live refusal vocabulary and adds two reasons. */
export const WATCH_TALK_REFUSAL_REASONS = [
  ...WATCH_LIVE_REFUSAL_REASONS,
  // 409 — another talker holds the camera (a watch, a WebRTC talk-back, or the camera itself).
  'busy',
  // 404 — the camera has no intercom.
  'talk-unsupported',
] as const
export const WatchTalkRefusalReasonSchema = z.enum(WATCH_TALK_REFUSAL_REASONS)
export type WatchTalkRefusalReason = z.infer<typeof WatchTalkRefusalReasonSchema>

export const WatchTalkRefusalSchema = z.object({
  reason: WatchTalkRefusalReasonSchema,
  /** Seconds, mirrors `Retry-After`. */
  retryAfterS: z.number().int().positive().optional(),
})
export type WatchTalkRefusal = z.infer<typeof WatchTalkRefusalSchema>

export interface WatchTalkPath {
  readonly deviceId: number
  readonly resource: 'session' | 'audio'
}

/** `/<deviceId>/session` or `/<deviceId>/audio`, nothing else. */
export function parseWatchTalkPath(rest: string): WatchTalkPath | null {
  const deviceId = liveMediaDeviceIdOfPath(rest)
  if (deviceId === null) return null
  const tail = rest.slice(`/${String(deviceId)}`.length)
  if (tail === '/session') return { deviceId, resource: 'session' }
  if (tail === '/audio') return { deviceId, resource: 'audio' }
  return null
}
