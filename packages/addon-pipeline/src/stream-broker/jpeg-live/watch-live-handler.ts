/**
 * The `live` data plane: the watch live-image protocol (planning#1282 P3b, wire in
 * `@dominevo/types` `watch-live-protocol`).
 *
 * The plane is `viewer`-tier with `deviceGate: 'live-media'`: by the time a request arrives here
 * the hub has verified the credential, run the WebRTC live-view check for the camera in the path
 * and stamped the caller headers. This handler therefore authenticates NOBODY; it binds a session
 * to the principal the hub named and refuses any other presenting its sid as "gone".
 *
 * A request never owns a child: the session holds one reference on the shared producer (see
 * `watch-live-sessions.ts`), and `GET /frame` is a long-poll on the producer's latest-frame
 * plane — a slow poller is served the newest picture, never a backlog.
 *
 * Every exit is one debug line tagged with the device (`watch live: request answered`); a refusal
 * is `info`/`warn` with its reason.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  errMsg,
  type IScopedLogger,
  parseWatchLivePath,
  WATCH_LIVE_HEADERS,
  WATCH_LIVE_KEEPALIVE_MS,
  WATCH_LIVE_LADDER,
  WATCH_LIVE_POLL_MS,
  type WatchLiveAudio,
  type WatchLiveRefusal,
  type WatchLiveRefusalReason,
  WatchLiveRenegotiationSchema,
  type WatchLiveSession,
  WatchLiveSessionRequestSchema,
} from '@dominevo/types'

import type { WatchAudioPlane } from '../watch-audio/watch-audio-plane.js'
import type { JpegFrame } from './jpeg-frame-plane.js'
import { type JpegLiveRefusalReason, JpegLiveRefusedError } from './jpeg-live-errors.js'
import type { PollCut, WatchLiveSessions, WatchSession } from './watch-live-sessions.js'

/** A peer that has not taken a whole frame this long after it was written is cut. */
export const WATCH_LIVE_WRITE_DEADLINE_MS = 10_000
const MAX_BODY_BYTES = 4_096

export interface WatchLiveHandlerDeps {
  readonly logger: IScopedLogger
  readonly sessions: WatchLiveSessions
  readonly now?: () => number
  readonly pollMs?: number
  readonly writeDeadlineMs?: number
  /** The camera's audio, offered on a session only when it has one (planning#1282 P3e-2). */
  readonly audio?: WatchAudioPlane
  /**
   * Can the camera be talked to? The SAME read the talk plane refuses by (`hasIntercom`), so a mic
   * is never offered that `talk-unsupported` would turn down. Throws when it cannot be read.
   */
  readonly talkSupported: (deviceId: number) => Promise<boolean>
}

/** Seconds a client should wait before it asks again, per reason. */
export const RETRY_AFTER_S: Readonly<Partial<Record<WatchLiveRefusalReason, number>>> = {
  'battery-asleep': 30,
  'battery-unavailable': 20,
  'source-unavailable': 10,
  'producer-failed': 5,
  capacity: 10,
  'rate-limited': 5,
}

export function statusOf(reason: WatchLiveRefusalReason): number {
  switch (reason) {
    case 'not-found':
      return 404
    case 'session-gone':
      return 410
    case 'rate-limited':
      return 429
    case 'bad-request':
      return 400
    case 'battery-asleep':
    case 'battery-unavailable':
    case 'source-unavailable':
    case 'producer-failed':
    case 'capacity':
      return 503
    default:
      return 401
  }
}

function wireReasonOf(reason: JpegLiveRefusalReason): WatchLiveRefusalReason {
  return reason === 'no-source' ? 'not-found' : reason
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name]
  return Array.isArray(value) ? value[0] : value
}

/** Who the hub says is calling: the user, and the personal device a device credential is bound to. */
export function ownerOf(req: IncomingMessage): string | null {
  const userId = header(req, CALLER_USER_ID_HEADER)
  if (userId === undefined || userId === '') return null
  return `${userId}|${header(req, CALLER_DEVICE_BINDING_HEADER) ?? ''}`
}

export function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        req.destroy()
        reject(new Error('body too large'))
        return
      }
      chunks.push(chunk)
    })
    req.once('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (text.trim() === '') {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(text))
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
    req.once('error', reject)
  })
}

export function createWatchLiveHandler(deps: WatchLiveHandlerDeps): DataPlaneHandler {
  const now = deps.now ?? Date.now
  const pollMs = deps.pollMs ?? WATCH_LIVE_POLL_MS
  const writeDeadlineMs = deps.writeDeadlineMs ?? WATCH_LIVE_WRITE_DEADLINE_MS

  const logExit = (
    deviceId: number | null,
    outcome: string,
    meta: Record<string, unknown> = {},
  ) => {
    deps.logger.debug('watch live: request answered', {
      ...(deviceId !== null ? { tags: { deviceId } } : {}),
      meta: { outcome, ...meta },
    })
  }

  const refuse = (
    res: ServerResponse,
    deviceId: number | null,
    reason: WatchLiveRefusalReason,
    extra: { readonly wakeable?: boolean; readonly detail?: string } = {},
  ): void => {
    const status = statusOf(reason)
    const retryAfterS = RETRY_AFTER_S[reason]
    const body: WatchLiveRefusal = {
      reason,
      ...(extra.wakeable !== undefined ? { wakeable: extra.wakeable } : {}),
      ...(retryAfterS !== undefined && (status === 429 || status === 503) ? { retryAfterS } : {}),
    }
    const payload = JSON.stringify(body)
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(payload)),
      'Cache-Control': 'no-store',
      [WATCH_LIVE_HEADERS.refusal]: reason,
      ...(retryAfterS !== undefined && (status === 429 || status === 503)
        ? { 'Retry-After': String(retryAfterS) }
        : {}),
    })
    res.end(payload)
    logExit(deviceId, 'refusal', {
      reason,
      status,
      ...(extra.detail !== undefined ? { detail: extra.detail } : {}),
    })
  }

  const refuseFromError = (res: ServerResponse, deviceId: number, err: unknown): void => {
    if (err instanceof JpegLiveRefusedError) {
      const reason = wireReasonOf(err.reason)
      // A sleeping battery camera is woken by a session opened with `play`; the client is told.
      refuse(res, deviceId, reason, {
        ...(reason === 'battery-asleep' ? { wakeable: true } : {}),
        detail: err.message,
      })
      return
    }
    deps.logger.error('watch live: the producer failed', {
      tags: { deviceId },
      meta: { error: errMsg(err) },
    })
    refuse(res, deviceId, 'producer-failed')
  }

  /** A failed read hides the mic (and says so); it never costs the picture. */
  const talkOf = async (deviceId: number): Promise<boolean> => {
    try {
      return await deps.talkSupported(deviceId)
    } catch (err) {
      deps.logger.warn('watch live: talk support could not be read — the mic is not offered', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      return false
    }
  }

  const sessionBody = (
    session: WatchSession,
    audio: WatchLiveAudio | null,
    talk: boolean,
  ): WatchLiveSession => ({
    sid: session.sid,
    w: session.width,
    fps: session.fps,
    slot: session.slot,
    ladder: WATCH_LIVE_LADDER,
    keepaliveMs: WATCH_LIVE_KEEPALIVE_MS,
    pollMs,
    poster: `/frame?sid=${session.sid}`,
    talk,
    ...(audio === null ? {} : { audio }),
  })

  const sendJson = (res: ServerResponse, status: number, body: WatchLiveSession): void => {
    const payload = JSON.stringify(body)
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(payload)),
      'Cache-Control': 'no-store',
    })
    res.end(payload)
  }

  const sendFrame = (
    req: IncomingMessage,
    res: ServerResponse,
    session: WatchSession,
    frame: JpegFrame,
  ): void => {
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(frame.data.length),
      'Cache-Control': 'no-store',
      [WATCH_LIVE_HEADERS.seq]: String(frame.seq),
      [WATCH_LIVE_HEADERS.capturedAt]: String(Math.trunc(frame.capturedAt)),
      [WATCH_LIVE_HEADERS.serverNow]: String(Math.trunc(now())),
      [WATCH_LIVE_HEADERS.width]: String(session.width),
      [WATCH_LIVE_HEADERS.fps]: String(session.fps),
    })
    // A peer that never drains must not hold a frame in memory for ever: the frame is whole in
    // the socket's buffer or the peer is cut (D447).
    const deadline = setTimeout(() => {
      if (res.writableFinished) return
      deps.logger.warn('watch live: peer did not drain', {
        tags: { deviceId: session.deviceId },
        meta: { sid: session.sid, bytes: frame.data.length, deadlineMs: writeDeadlineMs },
      })
      res.destroy()
    }, writeDeadlineMs)
    deadline.unref?.()
    const clear = (): void => clearTimeout(deadline)
    res.once('finish', clear)
    res.once('close', clear)
    res.end(req.method === 'HEAD' ? undefined : frame.data)
    logExit(session.deviceId, 'frame', {
      sid: session.sid,
      seq: frame.seq,
      bytes: frame.data.length,
    })
  }

  const keepalive = (
    res: ServerResponse,
    session: WatchSession,
    seq: number,
    why: string,
  ): void => {
    res.writeHead(204, {
      'Cache-Control': 'no-store',
      [WATCH_LIVE_HEADERS.seq]: String(seq),
      [WATCH_LIVE_HEADERS.serverNow]: String(Math.trunc(now())),
    })
    res.end()
    logExit(session.deviceId, '204', { sid: session.sid, why })
  }

  const parseAfter = (value: string | null): number | null | undefined => {
    if (value === null || value === '') return null
    if (!/^\d{1,16}$/.test(value)) return undefined
    const parsed = Number.parseInt(value, 10)
    return Number.isSafeInteger(parsed) ? parsed : undefined
  }

  const handleOpen = async (
    req: IncomingMessage,
    res: ServerResponse,
    deviceId: number,
    owner: string,
  ) => {
    let raw: unknown
    try {
      raw = await readJsonBody(req)
    } catch {
      refuse(res, deviceId, 'bad-request', { detail: 'unreadable body' })
      return
    }
    const parsed = WatchLiveSessionRequestSchema.safeParse(raw)
    if (!parsed.success) {
      refuse(res, deviceId, 'bad-request', { detail: parsed.error.issues[0]?.message ?? 'invalid' })
      return
    }
    try {
      const session = await deps.sessions.open({ deviceId, owner, request: parsed.data })
      let audio: WatchLiveAudio | null = null
      try {
        audio = (await deps.audio?.grant({ sid: session.sid, deviceId })) ?? null
      } catch (err) {
        // Audio is an extra: its failure never costs the picture.
        deps.logger.warn('watch live: the audio could not be offered', {
          tags: { deviceId },
          meta: { sid: session.sid, error: errMsg(err) },
        })
      }
      // The session may have ended while the encoder was awaited: a token for a dead session
      // must not outlive this call.
      if (audio !== null && !deps.sessions.alive(session.sid, deviceId)) {
        deps.audio?.revoke(session.sid)
        refuse(res, deviceId, 'session-gone', { detail: 'ended while audio was offered' })
        return
      }
      try {
        sendJson(res, 200, sessionBody(session, audio, await talkOf(deviceId)))
      } catch (err) {
        deps.audio?.revoke(session.sid)
        throw err
      }
      logExit(deviceId, 'session-open', { sid: session.sid, audio: audio !== null })
    } catch (err) {
      refuseFromError(res, deviceId, err)
    }
  }

  const handleRenegotiate = async (
    req: IncomingMessage,
    res: ServerResponse,
    session: WatchSession,
  ) => {
    let raw: unknown
    try {
      raw = await readJsonBody(req)
    } catch {
      refuse(res, session.deviceId, 'bad-request', { detail: 'unreadable body' })
      return
    }
    const parsed = WatchLiveRenegotiationSchema.safeParse(raw)
    if (!parsed.success) {
      refuse(res, session.deviceId, 'bad-request', {
        detail: parsed.error.issues[0]?.message ?? 'invalid',
      })
      return
    }
    try {
      const next = await deps.sessions.renegotiate(session, parsed.data)
      sendJson(
        res,
        200,
        sessionBody(next, deps.audio?.current(next.sid) ?? null, await talkOf(next.deviceId)),
      )
      logExit(session.deviceId, 'session-renegotiate', { sid: session.sid })
    } catch (err) {
      refuseFromError(res, session.deviceId, err)
    }
  }

  const handleFrame = async (
    req: IncomingMessage,
    res: ServerResponse,
    session: WatchSession,
    afterParam: string | null,
  ) => {
    const after = parseAfter(afterParam)
    if (after === undefined) {
      refuse(res, session.deviceId, 'bad-request', { detail: 'after is not a sequence' })
      return
    }
    // The producer ended since the last poll (the child died, was recycled): replace it here,
    // under the session, so the client keeps its sid.
    if (session.lease.plane.ended !== null) {
      try {
        await deps.sessions.reacquire(session)
      } catch (err) {
        refuseFromError(res, session.deviceId, err)
        return
      }
    }
    const poll = deps.sessions.beginPoll(session)
    const gone = new AbortController()
    const onClose = (): void => {
      // `req` also emits `close` when merely consumed: only a dead socket with an unfinished
      // response is a departure.
      if (!res.writableFinished && (res.socket?.destroyed ?? true)) gone.abort()
    }
    req.once('close', onClose)
    res.once('close', onClose)
    try {
      const plane = session.lease.plane
      const signal = AbortSignal.any([poll.signal, gone.signal])
      // No cursor: the canonical first image, at once when there is one.
      const latest = after === null ? plane.latest() : null
      const result =
        latest !== null
          ? ({ kind: 'frame', frame: latest } as const)
          : await plane.waitForNext(after ?? 0, pollMs, signal)
      if (result.kind === 'aborted') {
        const cut: PollCut | undefined = poll.signal.aborted
          ? (poll.signal.reason as PollCut | undefined)
          : undefined
        if (cut === 'superseded-poll' && !res.writableEnded && !res.destroyed) {
          keepalive(res, session, after ?? 0, 'superseded-poll')
        } else if (cut === 'session-closed' && !res.writableEnded && !res.destroyed) {
          refuse(res, session.deviceId, 'session-gone')
        } else {
          logExit(session.deviceId, 'abort', { sid: session.sid })
        }
        return
      }
      if (result.kind === 'frame') {
        sendFrame(req, res, session, result.frame)
        return
      }
      if (result.kind === 'ended') {
        logExit(session.deviceId, 'producer-ended', { sid: session.sid, reason: result.reason })
        refuse(res, session.deviceId, 'producer-failed', { detail: result.reason })
        return
      }
      keepalive(res, session, after ?? 0, 'nothing-newer')
    } finally {
      req.off('close', onClose)
      res.off('close', onClose)
      deps.sessions.endPoll(session, poll)
    }
  }

  return async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://plane.invalid')
    const path = parseWatchLivePath(url.pathname)
    const owner = ownerOf(req)
    if (owner === null) {
      // The hub always stamps the caller on a non-public plane; a request without it did not
      // come through the hub.
      logExit(path?.deviceId ?? null, 'refusal', { reason: 'invalid', why: 'no caller headers' })
      res.writeHead(401, { 'Cache-Control': 'no-store', [WATCH_LIVE_HEADERS.refusal]: 'invalid' })
      res.end()
      return
    }
    if (path === null) {
      refuse(res, null, 'not-found')
      return
    }
    const { deviceId, resource } = path
    const sid = url.searchParams.get('sid')
    try {
      if (resource === 'session' && req.method === 'POST') {
        await handleOpen(req, res, deviceId, owner)
        return
      }
      if (resource === 'session' && (req.method === 'PATCH' || req.method === 'DELETE')) {
        const session = sid === null ? null : deps.sessions.get(sid, deviceId, owner)
        if (session === null) {
          // A DELETE of a session already gone is what the caller wanted.
          if (req.method === 'DELETE') {
            res.writeHead(204, { 'Cache-Control': 'no-store' }).end()
            logExit(deviceId, 'delete-absent')
            return
          }
          refuse(res, deviceId, 'session-gone')
          return
        }
        if (req.method === 'DELETE') {
          await deps.sessions.close(session.sid, 'deleted')
          res.writeHead(204, { 'Cache-Control': 'no-store' }).end()
          logExit(deviceId, 'session-delete', { sid: session.sid })
          return
        }
        await handleRenegotiate(req, res, session)
        return
      }
      if (resource === 'frame' && (req.method === 'GET' || req.method === 'HEAD')) {
        const session = sid === null ? null : deps.sessions.get(sid, deviceId, owner)
        if (session === null) {
          refuse(res, deviceId, 'session-gone')
          return
        }
        await handleFrame(req, res, session, url.searchParams.get('after'))
        return
      }
      res.writeHead(405, { Allow: 'GET, HEAD, POST, PATCH, DELETE', 'Cache-Control': 'no-store' })
      res.end()
      logExit(deviceId, '405', { method: req.method ?? '' })
    } catch (err) {
      deps.logger.error('watch live: the handler failed', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      if (!res.headersSent) refuse(res, deviceId, 'producer-failed')
      else res.destroy()
    }
  }
}
