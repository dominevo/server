/**
 * The `talk` data plane: the watch talk protocol (planning#1282 P3e-1, wire in `@dominevo/types`
 * `watch-talk-protocol`).
 *
 * The plane is `viewer`-tier with `deviceGate: 'talk'`: by the time a request arrives the hub has
 * verified the credential, asked `intercom` create for the camera in the path and stamped the
 * caller headers. This handler authenticates nobody; a sid is bound to its camera and to the login
 * the hub named, and another presenting it is told the session is gone.
 *
 * Every exit is one debug line tagged with the device; a refusal is info/warn with its reason.
 * No token, credential key or session id is ever logged: the device names a request.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  callerCredentialKeyOf,
  type DataPlaneHandler,
  errMsg,
  type IScopedLogger,
  parseWatchTalkPath,
  WATCH_LIVE_HEADERS,
  WATCH_TALK_CHUNK_MAX_BYTES,
  WATCH_TALK_CODEC,
  WATCH_TALK_IDLE_MS,
  WATCH_TALK_MAX_MS,
  WATCH_TALK_SAMPLE_RATE,
  WATCH_TALK_SESSION_HEADER,
  WatchTalkAudioQuerySchema,
  type WatchTalkRefusal,
  type WatchTalkRefusalReason,
  type WatchTalkSession,
} from '@dominevo/types'

import { TalkOpenRefusedError, type TalkSession, type TalkSessions } from './talk-sessions.js'

export interface TalkHandlerDeps {
  readonly logger: IScopedLogger
  readonly sessions: TalkSessions
}

function statusOf(reason: WatchTalkRefusalReason): number {
  switch (reason) {
    case 'not-found':
    case 'talk-unsupported':
      return 404
    case 'busy':
      return 409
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

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name]
  return Array.isArray(value) ? value[0] : value
}

/**
 * The session a request names, in {@link WATCH_TALK_SESSION_HEADER} or in `?sid=`; `null` when it
 * names none. `conflict`: it names two.
 */
function namedSid(req: IncomingMessage, url: URL): { readonly sid: string | null } | 'conflict' {
  const inHeader = header(req, WATCH_TALK_SESSION_HEADER) ?? null
  const inQuery = url.searchParams.get('sid')
  if (inHeader !== null && inQuery !== null && inHeader !== inQuery) return 'conflict'
  return { sid: inHeader ?? inQuery }
}

const TWO_SESSIONS = 'the header and the query name two sessions'

/** The audio body, or `null` when it is over `limit` (the rest is discarded, not buffered). */
function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        over = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.once('end', () => resolve(over ? null : Buffer.concat(chunks)))
    req.once('error', reject)
  })
}

export function createTalkHandler(deps: TalkHandlerDeps): DataPlaneHandler {
  const { logger, sessions } = deps

  const logExit = (deviceId: number | null, outcome: string, meta: Record<string, unknown> = {}) =>
    logger.debug('watch talk: request answered', {
      ...(deviceId !== null ? { tags: { deviceId } } : {}),
      meta: { outcome, ...meta },
    })

  const refuse = (
    res: ServerResponse,
    deviceId: number | null,
    reason: WatchTalkRefusalReason,
    retryAfterS?: number,
    detail?: string,
  ): void => {
    const status = statusOf(reason)
    const body: WatchTalkRefusal = {
      reason,
      ...(retryAfterS !== undefined ? { retryAfterS: Math.max(1, Math.ceil(retryAfterS)) } : {}),
    }
    const payload = JSON.stringify(body)
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(payload)),
      'Cache-Control': 'no-store',
      [WATCH_LIVE_HEADERS.refusal]: reason,
      ...(body.retryAfterS !== undefined ? { 'Retry-After': String(body.retryAfterS) } : {}),
    })
    res.end(payload)
    logExit(deviceId, 'refusal', {
      reason,
      status,
      ...(detail !== undefined ? { detail } : {}),
    })
  }

  const noContent = (res: ServerResponse): void => {
    res.writeHead(204, { 'Cache-Control': 'no-store' })
    res.end()
  }

  const sessionBody = (session: TalkSession): WatchTalkSession => ({
    sid: session.sid,
    codec: WATCH_TALK_CODEC,
    sampleRate: WATCH_TALK_SAMPLE_RATE,
    channels: 1,
    maxMs: WATCH_TALK_MAX_MS,
    idleMs: WATCH_TALK_IDLE_MS,
    chunkMaxBytes: WATCH_TALK_CHUNK_MAX_BYTES,
  })

  const handleOpen = async (
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    deviceId: number,
    owner: string,
  ) => {
    req.resume()
    const named = namedSid(req, url)
    if (named === 'conflict') {
      refuse(res, deviceId, 'bad-request', undefined, TWO_SESSIONS)
      return
    }
    try {
      const session = await sessions.open({ deviceId, owner, sid: named.sid })
      const payload = JSON.stringify(sessionBody(session))
      res.writeHead(201, {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(payload)),
        'Cache-Control': 'no-store',
      })
      res.end(payload)
      logExit(deviceId, 'session-open')
    } catch (err) {
      if (err instanceof TalkOpenRefusedError) {
        refuse(res, deviceId, err.reason, err.retryAfterS, err.message)
        return
      }
      logger.error('watch talk: opening a session failed', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      refuse(res, deviceId, 'source-unavailable', 5)
    }
  }

  const handleAudio = async (
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    deviceId: number,
    owner: string,
  ) => {
    const named = namedSid(req, url)
    if (named === 'conflict') {
      req.resume()
      refuse(res, deviceId, 'bad-request', undefined, TWO_SESSIONS)
      return
    }
    const query = WatchTalkAudioQuerySchema.safeParse({
      sid: named.sid ?? '',
      seq: url.searchParams.get('seq') ?? '',
    })
    const type = header(req, 'content-type')?.split(';')[0]?.trim().toLowerCase()
    if (!query.success || (type !== undefined && type !== 'application/octet-stream')) {
      req.resume()
      refuse(res, deviceId, 'bad-request', undefined, 'sid, seq or content-type is invalid')
      return
    }
    const session = sessions.find(deviceId, query.data.sid, owner)
    if (session === null) {
      req.resume()
      refuse(res, deviceId, 'session-gone')
      return
    }
    const body = await readBody(req, WATCH_TALK_CHUNK_MAX_BYTES)
    if (body === null || body.length === 0) {
      refuse(
        res,
        deviceId,
        'bad-request',
        undefined,
        body === null ? 'body too large' : 'empty body',
      )
      return
    }
    // The session may have ended while the body was read.
    if (sessions.find(deviceId, query.data.sid, owner) === null) {
      refuse(res, deviceId, 'session-gone')
      return
    }
    const outcome = sessions.audio(session, query.data.seq, body)
    noContent(res)
    logExit(deviceId, 'audio', {
      seq: query.data.seq,
      bytes: body.length,
      outcome,
    })
  }

  const handleClose = async (
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    deviceId: number,
    owner: string,
  ) => {
    const named = namedSid(req, url)
    if (named === 'conflict') {
      refuse(res, deviceId, 'bad-request', undefined, TWO_SESSIONS)
      return
    }
    const { sid } = named
    if (sid === null || sid === '') {
      refuse(res, deviceId, 'bad-request', undefined, 'sid is required')
      return
    }
    const session = sessions.find(deviceId, sid, owner)
    if (session !== null) await sessions.close(session, 'deleted')
    noContent(res)
    logExit(deviceId, 'session-close', { found: session !== null })
  }

  return async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://plane.invalid')
    const path = parseWatchTalkPath(url.pathname)
    // The login the session belongs to: another one of the same person is another talker.
    const owner = callerCredentialKeyOf(req)
    if (owner === null) {
      logExit(path?.deviceId ?? null, 'refusal', {
        reason: 'invalid',
        why: 'no credential key',
      })
      res.writeHead(401, {
        'Cache-Control': 'no-store',
        [WATCH_LIVE_HEADERS.refusal]: 'invalid',
      })
      res.end()
      return
    }
    if (path === null) {
      req.resume()
      refuse(res, null, 'not-found')
      return
    }
    const { deviceId, resource } = path
    try {
      if (resource === 'session' && req.method === 'POST') {
        await handleOpen(req, res, url, deviceId, owner)
        return
      }
      if (resource === 'session' && req.method === 'DELETE') {
        req.resume()
        await handleClose(req, res, url, deviceId, owner)
        return
      }
      if (resource === 'audio' && req.method === 'POST') {
        await handleAudio(req, res, url, deviceId, owner)
        return
      }
      req.resume()
      refuse(res, deviceId, 'not-found', undefined, `${req.method ?? ''} ${resource}`)
    } catch (err) {
      logger.error('watch talk: a request failed', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      if (!res.headersSent) refuse(res, deviceId, 'source-unavailable', 5)
      else res.destroy()
    }
  }
}
