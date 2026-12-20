/**
 * The two HTTP planes of LL-HLS (planning#1359 P3): the gated session plane and the public media
 * plane. Wire in `@dominevo/types` `live-hls-protocol`; the session store holds every rule about
 * who may read what (`live-hls-sessions.ts`).
 *
 * ## Session plane (`live-hls`, `viewer` access, `deviceGate: 'live-media'`)
 *
 * The hub has verified the credential, run the live-view check for the camera in the path and
 * stamped the caller headers; this handler authenticates NOBODY. `POST` opens, `PATCH` is the
 * keepalive (the ONLY thing that extends a session), `DELETE` closes. `intent` is admission's:
 * a sleeping battery camera is woken by `play` and never by `glance`.
 *
 * ## Media plane (`live-hls-media`, `public`)
 *
 * AVPlayer cannot send a `Bearer` header, so the credential is the token in the path. A token is
 * honoured exactly while its session lives, and nothing served here extends it. An unknown or
 * dead token is `404 session-gone`, `no-store`. The path (token included) is never logged.
 *
 * ## Blocking playlist reload
 *
 * `?_HLS_msn=<n>[&_HLS_part=<p>]` parks the request on the ring until that part (or segment)
 * exists, or `blockingReloadTimeoutMs` passes. Outcomes map as: `ready` -> the playlist,
 * `superseded` -> the CURRENT playlist (the part asked for can never exist; the playlist names the
 * real next one), `too-far` -> 400, `timeout` -> 503 + Retry-After, `ended` -> 503
 * `producer-failed`, `disposed` -> 410 `session-gone`.
 *
 * Every body goes through {@link writeBodyWithDrain} (D447), and every exit is one log line
 * tagged with the camera: a refusal is `debug` with its reason, a cut peer is `warn`.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  type DataPlaneHandler,
  errMsg,
  type IScopedLogger,
  LIVE_HLS_DEFAULT_PROFILE,
  LIVE_HLS_KEEPALIVE_MS,
  LIVE_HLS_MEDIA_PLANE_PREFIX,
  type LiveHlsIntent,
  type LiveHlsSession,
  LiveHlsSessionRequestSchema,
  parseLiveHlsMediaPath,
  parseLiveHlsSessionPath,
  WATCH_LIVE_HEADERS,
  type CamProfile,
  type WatchLiveRefusal,
  type WatchLiveRefusalReason,
} from '@dominevo/types'

import { JpegLiveRefusedError, type JpegLiveRefusalReason } from '../jpeg-live/jpeg-live-errors.js'
import { ownerOf, readJsonBody, RETRY_AFTER_S, statusOf } from '../jpeg-live/watch-live-handler.js'
import type { JpegAdmission } from '../stream-broker/egress-transcode-manager.js'
import { LiveHlsTranscodeRequiredError } from './egress-live-hls-source.js'
import { buildLiveHlsPlaylist } from './live-hls-playlist.js'
import type { LiveHlsSessions, LiveHlsViewerSession } from './live-hls-sessions.js'
import { type DrainOutcome, writeBodyWithDrain } from './write-with-drain.js'

/** The spec: a blocking reload is held for about three target durations. */
export const LIVE_HLS_BLOCKING_RELOAD_TIMEOUT_MS = 6_000
/** How long the first playlist waits for the first part of a freshly started remux. */
export const LIVE_HLS_FIRST_PLAYLIST_WAIT_MS = 4_000
/** A peer that has not taken the bytes this long after the socket filled is cut. */
export const LIVE_HLS_WRITE_DEADLINE_MS = 10_000

export interface LiveHlsAdmitInput {
  readonly deviceId: number
  readonly profile: CamProfile
  readonly intent: LiveHlsIntent
}

export interface LiveHlsPlanesDeps {
  readonly logger: IScopedLogger
  /** The bare addon id: the media plane is reachable at `/addon/<id>/live-hls-media`. */
  readonly addonId: string
  readonly sessions: LiveHlsSessions
  /** May a remux start for this camera now? Wakes a sleeper only for `play`. */
  readonly admit: (input: LiveHlsAdmitInput) => Promise<JpegAdmission>
  readonly blockingReloadTimeoutMs?: number
  readonly firstPlaylistWaitMs?: number
  readonly writeDeadlineMs?: number
}

export interface LiveHlsPlanes {
  readonly session: DataPlaneHandler
  readonly media: DataPlaneHandler
}

const MAX_QUERY_NUMBER = /^\d{1,12}$/

function wireReasonOf(reason: JpegLiveRefusalReason): WatchLiveRefusalReason {
  return reason === 'no-source' ? 'not-found' : reason
}

type QueryNumber = number | null | 'invalid'

function queryNumber(value: string | null): QueryNumber {
  if (value === null) return null
  if (!MAX_QUERY_NUMBER.test(value)) return 'invalid'
  return Number.parseInt(value, 10)
}

interface Answer {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array
}

export function createLiveHlsPlanes(deps: LiveHlsPlanesDeps): LiveHlsPlanes {
  const reloadTimeoutMs = deps.blockingReloadTimeoutMs ?? LIVE_HLS_BLOCKING_RELOAD_TIMEOUT_MS
  const firstPlaylistWaitMs = deps.firstPlaylistWaitMs ?? LIVE_HLS_FIRST_PLAYLIST_WAIT_MS
  const writeDeadlineMs = deps.writeDeadlineMs ?? LIVE_HLS_WRITE_DEADLINE_MS
  const encoder = new TextEncoder()

  const logExit = (
    deviceId: number | null,
    outcome: string,
    meta: Record<string, unknown> = {},
  ): void => {
    deps.logger.debug('live hls: request answered', {
      ...(deviceId === null ? {} : { tags: { deviceId } }),
      meta: { outcome, ...meta },
    })
  }

  /** The ONE place a response body leaves: headers, then the body with drain, then the log. */
  const send = async (
    req: IncomingMessage,
    res: ServerResponse,
    deviceId: number | null,
    answer: Answer,
    label: string,
  ): Promise<DrainOutcome> => {
    res.writeHead(answer.status, {
      ...answer.headers,
      'Content-Length': String(answer.body.length),
    })
    const outcome =
      req.method === 'HEAD'
        ? await writeBodyWithDrain(res, new Uint8Array(0), { deadlineMs: writeDeadlineMs })
        : await writeBodyWithDrain(res, answer.body, { deadlineMs: writeDeadlineMs })
    if (outcome === 'cut') {
      deps.logger.warn('live hls: peer did not drain — cut', {
        ...(deviceId === null ? {} : { tags: { deviceId } }),
        meta: { resource: label, bytes: answer.body.length, deadlineMs: writeDeadlineMs },
      })
    } else {
      logExit(deviceId, outcome === 'sent' ? label : 'peer-left', {
        status: answer.status,
        bytes: answer.body.length,
      })
    }
    return outcome
  }

  const refuse = async (
    req: IncomingMessage,
    res: ServerResponse,
    deviceId: number | null,
    reason: WatchLiveRefusalReason,
    extra: {
      readonly wakeable?: boolean
      readonly detail?: string
      /** The media plane answers a dead token `404`, never `410`: one answer, nothing to learn. */
      readonly status?: number
    } = {},
  ): Promise<void> => {
    const status = extra.status ?? statusOf(reason)
    const retryAfterS = RETRY_AFTER_S[reason]
    const retry = retryAfterS !== undefined && (status === 429 || status === 503)
    const body: WatchLiveRefusal = {
      reason,
      ...(extra.wakeable === undefined ? {} : { wakeable: extra.wakeable }),
      ...(retry ? { retryAfterS } : {}),
    }
    logExit(deviceId, 'refusal', {
      reason,
      status,
      ...(extra.detail === undefined ? {} : { detail: extra.detail }),
    })
    await send(
      req,
      res,
      deviceId,
      {
        status,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          [WATCH_LIVE_HEADERS.refusal]: reason,
          ...(retry ? { 'Retry-After': String(retryAfterS) } : {}),
        },
        body: encoder.encode(JSON.stringify(body)),
      },
      'refusal-body',
    )
  }

  const mediaUrl = (session: LiveHlsViewerSession): string =>
    `/addon/${deps.addonId}/${LIVE_HLS_MEDIA_PLANE_PREFIX}/${String(session.deviceId)}/${session.token}/index.m3u8`

  const sessionBody = (session: LiveHlsViewerSession): LiveHlsSession => ({
    sid: session.sid,
    url: mediaUrl(session),
    profile: session.profile,
    keepaliveMs: LIVE_HLS_KEEPALIVE_MS,
    partTargetMs: session.lease.partTargetMs,
  })

  const sendSession = (
    req: IncomingMessage,
    res: ServerResponse,
    session: LiveHlsViewerSession,
    label: string,
  ): Promise<DrainOutcome> =>
    send(
      req,
      res,
      session.deviceId,
      {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: encoder.encode(JSON.stringify(sessionBody(session))),
      },
      label,
    )

  const refuseFromError = async (
    req: IncomingMessage,
    res: ServerResponse,
    deviceId: number,
    err: unknown,
  ): Promise<void> => {
    if (err instanceof JpegLiveRefusedError) {
      const reason = wireReasonOf(err.reason)
      await refuse(req, res, deviceId, reason, {
        ...(reason === 'battery-asleep' ? { wakeable: true } : {}),
        detail: err.message,
      })
      return
    }
    if (err instanceof LiveHlsTranscodeRequiredError) {
      await refuse(req, res, deviceId, 'source-unavailable', { detail: err.message })
      return
    }
    deps.logger.error('live hls: the producer failed', {
      tags: { deviceId },
      meta: { error: errMsg(err) },
    })
    await refuse(req, res, deviceId, 'producer-failed')
  }

  const handleOpen = async (
    req: IncomingMessage,
    res: ServerResponse,
    deviceId: number,
    owner: string,
  ): Promise<void> => {
    let raw: unknown
    try {
      raw = await readJsonBody(req)
    } catch {
      await refuse(req, res, deviceId, 'bad-request', { detail: 'unreadable body' })
      return
    }
    const parsed = LiveHlsSessionRequestSchema.safeParse(raw)
    if (!parsed.success) {
      await refuse(req, res, deviceId, 'bad-request', {
        detail: parsed.error.issues[0]?.message ?? 'invalid',
      })
      return
    }
    const request = parsed.data
    const profile = request.profile ?? LIVE_HLS_DEFAULT_PROFILE
    try {
      const admission = await deps.admit({ deviceId, profile, intent: request.intent })
      if (!admission.admit) {
        deps.logger.info('live hls: refused by admission', {
          tags: { deviceId },
          meta: { reason: admission.reason, intent: request.intent, detail: admission.detail },
        })
        throw new JpegLiveRefusedError(deviceId, admission.reason, admission.detail)
      }
      const session = await deps.sessions.open({ deviceId, owner, request })
      await sendSession(req, res, session, 'session-open')
    } catch (err) {
      await refuseFromError(req, res, deviceId, err)
    }
  }

  const session: DataPlaneHandler = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://plane.invalid')
    const deviceId = parseLiveHlsSessionPath(url.pathname)
    const owner = ownerOf(req)
    if (owner === null) {
      // The hub always stamps the caller on a non-public plane.
      logExit(deviceId, 'refusal', { reason: 'invalid', why: 'no caller headers' })
      res.writeHead(401, { 'Cache-Control': 'no-store', [WATCH_LIVE_HEADERS.refusal]: 'invalid' })
      res.end()
      return
    }
    if (deviceId === null) {
      await refuse(req, res, null, 'not-found')
      return
    }
    const sid = url.searchParams.get('sid')
    try {
      if (req.method === 'POST') {
        await handleOpen(req, res, deviceId, owner)
        return
      }
      if (req.method === 'PATCH' || req.method === 'DELETE') {
        const found = sid === null ? null : deps.sessions.get(sid, deviceId, owner)
        if (req.method === 'DELETE') {
          // A DELETE of a session already gone is what the caller wanted.
          if (found !== null) await deps.sessions.close(found.sid, 'deleted')
          res.writeHead(204, { 'Cache-Control': 'no-store' }).end()
          logExit(deviceId, found === null ? 'delete-absent' : 'session-delete')
          return
        }
        if (found === null) {
          await refuse(req, res, deviceId, 'session-gone')
          return
        }
        await sendSession(req, res, found, 'session-keepalive')
        return
      }
      res.writeHead(405, { Allow: 'POST, PATCH, DELETE', 'Cache-Control': 'no-store' })
      res.end()
      logExit(deviceId, '405', { method: req.method ?? '' })
    } catch (err) {
      deps.logger.error('live hls: the session handler failed', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      if (!res.headersSent) await refuse(req, res, deviceId, 'producer-failed')
      else res.destroy()
    }
  }

  const serveMedia = async (
    req: IncomingMessage,
    res: ServerResponse,
    live: LiveHlsViewerSession,
    resource: NonNullable<ReturnType<typeof parseLiveHlsMediaPath>>,
    query: URLSearchParams,
  ): Promise<void> => {
    const { deviceId } = live
    const ring = live.lease.ring
    const bytes = (data: Uint8Array | null, label: string): Promise<void> | null =>
      data === null
        ? null
        : send(
            req,
            res,
            deviceId,
            {
              status: 200,
              headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'max-age=5' },
              body: data,
            },
            label,
          ).then(() => undefined)

    if (resource.resource === 'init') {
      const sent = bytes(ring.initSegment, 'init')
      if (sent === null)
        await refuse(req, res, deviceId, 'source-unavailable', { detail: 'no init yet' })
      else await sent
      return
    }
    if (resource.resource === 'part') {
      const part = ring.getPart(resource.msn, resource.part)
      const sent = bytes(part?.data ?? null, 'part')
      if (sent === null) await refuse(req, res, deviceId, 'not-found', { detail: 'part not held' })
      else await sent
      return
    }
    if (resource.resource === 'segment') {
      const sent = bytes(ring.getSegment(resource.msn), 'segment')
      if (sent === null) {
        await refuse(req, res, deviceId, 'not-found', { detail: 'segment not held' })
      } else await sent
      return
    }

    const msn = queryNumber(query.get('_HLS_msn'))
    const part = queryNumber(query.get('_HLS_part'))
    if (msn === 'invalid' || part === 'invalid' || (msn === null && part !== null)) {
      await refuse(req, res, deviceId, 'bad-request', { detail: 'bad blocking-reload query' })
      return
    }
    if (ring.ended !== null) {
      await refuse(req, res, deviceId, 'producer-failed', { detail: `remux ended: ${ring.ended}` })
      return
    }
    const waited =
      msn !== null
        ? await ring.waitForPart(msn, part, reloadTimeoutMs)
        : ring.snapshot().length === 0
          ? await ring.waitForPart(0, 0, firstPlaylistWaitMs)
          : 'ready'
    if (res.destroyed) {
      logExit(deviceId, 'abort', { waited })
      return
    }
    // The session may have ended while the request was parked.
    if (deps.sessions.byToken(live.token, deviceId) === null) {
      await refuse(req, res, deviceId, 'session-gone', {
        detail: 'ended while waiting',
        status: 404,
      })
      return
    }
    switch (waited) {
      case 'too-far':
        await refuse(req, res, deviceId, 'bad-request', { detail: 'msn too far ahead' })
        return
      case 'timeout':
        await refuse(req, res, deviceId, 'source-unavailable', { detail: 'reload timed out' })
        return
      case 'ended':
        await refuse(req, res, deviceId, 'producer-failed', { detail: 'remux ended' })
        return
      case 'disposed':
        await refuse(req, res, deviceId, 'session-gone', { detail: 'ring disposed', status: 404 })
        return
      case 'ready':
      case 'superseded':
        break
    }
    const playlist = buildLiveHlsPlaylist({
      segments: ring.snapshot(),
      partTargetMs: live.lease.partTargetMs,
      longestSegmentMs: ring.longestSegmentMs,
    })
    if (playlist === null) {
      await refuse(req, res, deviceId, 'source-unavailable', { detail: 'no part yet' })
      return
    }
    await send(
      req,
      res,
      deviceId,
      {
        status: 200,
        headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' },
        body: encoder.encode(playlist),
      },
      waited === 'superseded' ? 'playlist-superseded' : 'playlist',
    )
  }

  const media: DataPlaneHandler = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://plane.invalid')
    const path = parseLiveHlsMediaPath(url.pathname)
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' })
      res.end()
      logExit(path?.deviceId ?? null, '405', { method: req.method ?? '' })
      return
    }
    const live = path === null ? null : deps.sessions.byToken(path.token, path.deviceId)
    if (path === null || live === null) {
      // An unknown or dead token: one answer, whatever the reason. The path is NOT logged.
      await refuse(req, res, path?.deviceId ?? null, 'session-gone', { status: 404 })
      return
    }
    try {
      await serveMedia(req, res, live, path, url.searchParams)
    } catch (err) {
      deps.logger.error('live hls: the media handler failed', {
        tags: { deviceId: live.deviceId },
        meta: { error: errMsg(err) },
      })
      if (!res.headersSent) await refuse(req, res, live.deviceId, 'producer-failed')
      else res.destroy()
    }
  }

  return { session, media }
}
