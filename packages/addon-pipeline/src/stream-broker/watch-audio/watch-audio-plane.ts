/**
 * The `live-audio` data plane: HLS audio-only for an Apple Watch (planning#1282 P3e-2).
 *
 * AVPlayer cannot send a `Bearer` header, so this plane is `public` tier and the credential is
 * the `audioToken` in the path. The hub's live-media gate ran at the SESSION open (the token is
 * only ever minted there); here a token is honoured exactly while its session lives:
 *
 *   - 128+ random bits, bound to the sid, the camera and the transport the session was opened
 *     over (`x-forwarded-proto` as the hub forwarded it);
 *   - it dies with the session (delete, idle expiry, supersede, shutdown) — `SessionStore.onClosed`;
 *   - every fetch is the session's keepalive, so a player that stops fetching ends the session;
 *   - it is never logged: lines name the sid and the camera only, and the hub's request line is
 *     the only other place a path is written;
 *   - an unknown or dead token is `404` with `X-Live-Refusal: session-gone`, `no-store`.
 */
import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  type DataPlaneHandler,
  type IScopedLogger,
  parseWatchLiveAudioPath,
  WATCH_LIVE_AUDIO_PLANE_PREFIX,
  WATCH_LIVE_HEADERS,
  type WatchLiveAudio,
  type WatchLiveRefusalReason,
} from '@dominevo/types'

import { renderAudioPlaylist } from './audio-playlist.js'
import type { WatchAudioEncoders, WatchAudioLease } from './watch-audio-encoder.js'

export type WatchAudioAvailability = 'available' | 'no-audio' | 'remote'

export interface WatchAudioPlaneDeps {
  readonly logger: IScopedLogger
  readonly addonId: string
  readonly encoders: WatchAudioEncoders
  /** Keepalive: `false` when the session is gone. */
  readonly touchSession: (sid: string, deviceId: number) => boolean
  readonly availability: (deviceId: number) => Promise<WatchAudioAvailability>
  readonly now?: () => number
  /** How long a playlist request waits for the first segment. */
  readonly firstSegmentWaitMs?: number
  readonly maxRequestsPerWindow?: number
  readonly rateWindowMs?: number
}

export interface WatchAudioPlane {
  /** The audio of a freshly opened session, or `null` (no audio, remote, encoder refused). */
  grant(input: {
    readonly sid: string
    readonly deviceId: number
    readonly transport: string
  }): Promise<WatchLiveAudio | null>
  /** The audio a session already holds (a renegotiation keeps it). */
  current(sid: string): WatchLiveAudio | null
  revoke(sid: string): void
  readonly handler: DataPlaneHandler
  dispose(): void
}

interface Grant {
  readonly token: string
  readonly sid: string
  readonly deviceId: number
  readonly transport: string
  readonly lease: WatchAudioLease
  windowStart: number
  requests: number
}

/** The transport the hub saw for a request, as the header it forwarded says. */
export function transportOf(req: IncomingMessage): string {
  const raw = req.headers['x-forwarded-proto']
  const first = (Array.isArray(raw) ? raw[0] : raw)?.split(',')[0]?.trim().toLowerCase()
  return first === undefined ? '' : first
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export function createWatchAudioPlane(deps: WatchAudioPlaneDeps): WatchAudioPlane {
  const now = deps.now ?? Date.now
  const firstSegmentWaitMs = deps.firstSegmentWaitMs ?? 4_000
  const maxRequests = deps.maxRequestsPerWindow ?? 60
  const rateWindowMs = deps.rateWindowMs ?? 10_000
  const byToken = new Map<string, Grant>()
  const bySid = new Map<string, Grant>()
  const loggedRemote = new Set<number>()

  const urlOf = (grant: Grant): WatchLiveAudio => ({
    url: `/addon/${deps.addonId}/${WATCH_LIVE_AUDIO_PLANE_PREFIX}/${String(grant.deviceId)}/${grant.token}/index.m3u8`,
  })

  const revoke = (sid: string): void => {
    const grant = bySid.get(sid)
    if (grant === undefined) return
    bySid.delete(sid)
    byToken.delete(grant.token)
    grant.lease.release()
    deps.logger.debug('watch audio: token revoked with its session', {
      tags: { deviceId: grant.deviceId },
      meta: { sid },
    })
  }

  const refuse = (
    res: ServerResponse,
    status: number,
    reason: WatchLiveRefusalReason,
    retryAfterS?: number,
  ): void => {
    res.writeHead(status, {
      'Cache-Control': 'no-store',
      [WATCH_LIVE_HEADERS.refusal]: reason,
      ...(retryAfterS === undefined ? {} : { 'Retry-After': String(retryAfterS) }),
    })
    res.end()
  }

  const handler: DataPlaneHandler = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://plane.invalid')
    const path = parseWatchLiveAudioPath(url.pathname)
    const grant = path === null ? undefined : byToken.get(path.token)
    if (
      path === null ||
      grant === undefined ||
      grant.deviceId !== path.deviceId ||
      grant.transport !== transportOf(req) ||
      (req.method !== 'GET' && req.method !== 'HEAD')
    ) {
      refuse(res, 404, 'session-gone')
      return
    }
    if (!deps.touchSession(grant.sid, grant.deviceId)) {
      revoke(grant.sid)
      refuse(res, 404, 'session-gone')
      return
    }
    const at = now()
    if (at - grant.windowStart >= rateWindowMs) {
      grant.windowStart = at
      grant.requests = 0
    }
    grant.requests += 1
    if (grant.requests > maxRequests) {
      refuse(res, 429, 'rate-limited', 5)
      return
    }
    const ended = grant.lease.ended()
    if (ended !== null) {
      refuse(res, 503, 'source-unavailable', 5)
      return
    }
    if (path.resource === 'segment') {
      const segment = grant.lease.window.get(path.seq ?? -1)
      if (segment === null) {
        refuse(res, 404, 'not-found')
        return
      }
      res.writeHead(200, {
        'Content-Type': 'audio/aac',
        'Content-Length': String(segment.data.length),
        'Cache-Control': 'max-age=5',
      })
      res.end(req.method === 'HEAD' ? undefined : segment.data)
      return
    }
    const deadline = at + firstSegmentWaitMs
    while (
      grant.lease.window.list().length === 0 &&
      grant.lease.ended() === null &&
      now() < deadline
    ) {
      if (res.destroyed) return
      await sleep(100)
    }
    const playlist = renderAudioPlaylist(grant.lease.window.list())
    if (playlist === null) {
      refuse(res, 503, 'source-unavailable', 2)
      return
    }
    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Content-Length': String(Buffer.byteLength(playlist)),
      'Cache-Control': 'no-store',
    })
    res.end(req.method === 'HEAD' ? undefined : playlist)
  }

  return {
    async grant({ sid, deviceId, transport }) {
      const availability = await deps.availability(deviceId)
      if (availability === 'remote') {
        if (!loggedRemote.has(deviceId)) {
          loggedRemote.add(deviceId)
          deps.logger.debug(
            'watch audio: not offered — this camera is served by another node (frames are relayed)',
            { tags: { deviceId } },
          )
        }
        return null
      }
      if (availability !== 'available') return null
      const lease = await deps.encoders.acquire(deviceId)
      if (lease === null) return null
      const grant: Grant = {
        token: randomBytes(24).toString('base64url'),
        sid,
        deviceId,
        transport,
        lease,
        windowStart: now(),
        requests: 0,
      }
      byToken.set(grant.token, grant)
      bySid.set(sid, grant)
      return urlOf(grant)
    },
    current(sid) {
      const grant = bySid.get(sid)
      return grant === undefined ? null : urlOf(grant)
    },
    revoke,
    handler,
    dispose() {
      for (const sid of [...bySid.keys()]) revoke(sid)
    },
  }
}
