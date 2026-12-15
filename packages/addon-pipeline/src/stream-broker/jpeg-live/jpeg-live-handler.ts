/**
 * The `jpeg` data plane: a per-frame LONG-POLL on a signed link.
 *
 * `GET /<deviceId>.jpg?slot=low&w=<ladder>&fps=<n>&intent=1&exp=…&sig=…&after=<seq>`
 *
 * Answers the NEXT frame newer than `after` (or newer than the `If-None-Match`
 * sequence, whichever is later), at once when there is one and otherwise as
 * soon as one is cut. Nothing newer inside the poll window answers 304 (or 204
 * for a poller that holds nothing yet). One request is one picture: no
 * multipart, so it survives a relay, a tunnel and a watch's network stack.
 *
 * ## The lease
 *
 * A request does not own a child. The handler holds ONE lease per
 * (device, slot, width, fps) — a single `acquireJpegFrames` reference however
 * many pollers there are — refreshed by every request and released once nobody
 * has polled for `idleReleaseMs` and no poller is parked. A holder that simply
 * walks away therefore costs nothing after the idle window, and a second
 * poller joins the running child.
 *
 * The route is public, so the signature is the whole of the authorisation, and
 * every way it can fail answers the same 404.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DataPlaneHandler, IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'

import type {
  JpegFrameHandle,
  JpegFrameRequest,
} from '../stream-broker/egress-transcode-manager.js'
import { JpegLiveRefusedError } from './jpeg-live-errors.js'
import { parseVerifiedJpegLiveRequest, type JpegLiveLinkClaims } from './jpeg-live-link.js'
import type { JpegFrame } from './jpeg-frame-plane.js'

/** How long one poll waits for a newer frame. */
export const JPEG_LIVE_LONG_POLL_MS = 8_000
/** Idle time after which an unpolled lease is released. */
export const JPEG_LIVE_IDLE_RELEASE_MS = 10_000
/** A peer that has not taken a whole frame this long after it was written is cut. */
export const JPEG_LIVE_WRITE_DEADLINE_MS = 10_000
/** At most one "link refused" line per window: a public route is not a log oracle either. */
export const JPEG_LIVE_REFUSAL_LOG_WINDOW_MS = 10_000

export interface JpegLiveHandlerDeps {
  readonly logger: IScopedLogger
  /** The signing secret, or `null` while it cannot be established. */
  readonly secret: () => Promise<string | null>
  readonly acquire: (request: JpegFrameRequest) => Promise<JpegFrameHandle>
  readonly release: (pipelineKey: string) => Promise<unknown>
  readonly now?: () => number
  readonly longPollMs?: number
  readonly idleReleaseMs?: number
  readonly writeDeadlineMs?: number
  readonly refusalLogWindowMs?: number
}

export interface JpegLiveHandler {
  readonly handler: DataPlaneHandler
  /** Leases currently held. */
  leaseCount(): number
  /** Release every lease. The addon's shutdown calls it. */
  dispose(): Promise<void>
}

interface Lease {
  readonly handle: JpegFrameHandle
  readonly claims: JpegLiveLinkClaims
  lastTouchAt: number
  timer: NodeJS.Timeout | null
}

function leaseKey(claims: JpegLiveLinkClaims): string {
  return `${String(claims.deviceId)}:${claims.slot}:${String(claims.width)}:${String(claims.fps)}`
}

function etagOf(seq: number): string {
  return `"${String(seq)}"`
}

/** The sequence an `If-None-Match` names, or 0. Weak validators are accepted. */
function seqFromEtag(header: string | undefined): number {
  if (header === undefined) return 0
  const match = /^(?:W\/)?"(\d+)"$/.exec(header.trim())
  const value = match?.[1]
  if (value === undefined) return 0
  const parsed = Number.parseInt(value, 10)
  return Number.isSafeInteger(parsed) ? parsed : 0
}

function refusalStatus(error: JpegLiveRefusedError): number {
  return error.reason === 'no-source' ? 404 : 503
}

export function createJpegLiveHandler(deps: JpegLiveHandlerDeps): JpegLiveHandler {
  const now = deps.now ?? Date.now
  const longPollMs = deps.longPollMs ?? JPEG_LIVE_LONG_POLL_MS
  const idleReleaseMs = deps.idleReleaseMs ?? JPEG_LIVE_IDLE_RELEASE_MS
  const writeDeadlineMs = deps.writeDeadlineMs ?? JPEG_LIVE_WRITE_DEADLINE_MS
  const refusalLogWindowMs = deps.refusalLogWindowMs ?? JPEG_LIVE_REFUSAL_LOG_WINDOW_MS
  const leases = new Map<string, Lease>()
  const acquiring = new Map<string, Promise<Lease>>()

  const dropLease = async (key: string, why: string): Promise<void> => {
    const lease = leases.get(key)
    if (lease === undefined) return
    leases.delete(key)
    if (lease.timer !== null) clearTimeout(lease.timer)
    deps.logger.info('jpeg live: lease released', {
      tags: { deviceId: lease.claims.deviceId },
      meta: { pipelineKey: lease.handle.pipelineKey, why },
    })
    try {
      await deps.release(lease.handle.pipelineKey)
    } catch (err) {
      deps.logger.warn('jpeg live: releasing a lease failed', {
        tags: { deviceId: lease.claims.deviceId },
        meta: { pipelineKey: lease.handle.pipelineKey, error: errMsg(err) },
      })
    }
  }

  const armIdleTimer = (key: string, lease: Lease): void => {
    if (lease.timer !== null) clearTimeout(lease.timer)
    lease.timer = setTimeout(() => {
      lease.timer = null
      const idleFor = now() - lease.lastTouchAt
      // A parked poller is demand, however long ago it arrived.
      if (lease.handle.plane.waiterCount > 0 || idleFor < idleReleaseMs) {
        armIdleTimer(key, lease)
        return
      }
      void dropLease(key, 'idle')
    }, idleReleaseMs)
    lease.timer.unref?.()
  }

  const leaseFor = async (claims: JpegLiveLinkClaims): Promise<Lease> => {
    const key = leaseKey(claims)
    const held = leases.get(key)
    if (held !== undefined && held.handle.plane.ended === null) {
      held.lastTouchAt = now()
      return held
    }
    if (held !== undefined) await dropLease(key, 'producer-ended')
    const inflight = acquiring.get(key)
    if (inflight !== undefined) return inflight
    const start = (async (): Promise<Lease> => {
      const handle = await deps.acquire({
        deviceId: claims.deviceId,
        slot: claims.slot,
        width: claims.width,
        fps: claims.fps,
        liveIntent: claims.liveIntent,
      })
      const lease: Lease = { handle, claims, lastTouchAt: now(), timer: null }
      leases.set(key, lease)
      armIdleTimer(key, lease)
      return lease
    })()
    acquiring.set(key, start)
    try {
      return await start
    } finally {
      acquiring.delete(key)
    }
  }

  const logExit = (
    claims: JpegLiveLinkClaims,
    outcome: string,
    meta: Record<string, unknown> = {},
  ): void => {
    deps.logger.debug('jpeg live: request answered', {
      tags: { deviceId: claims.deviceId },
      meta: { outcome, slot: claims.slot, width: claims.width, fps: claims.fps, ...meta },
    })
  }

  // A forged, expired or malformed link is one line per window, with a count
  // of the ones suppressed — never the url or the signature, and never which of
  // the three it was (the answer does not say either).
  let lastRefusedLogAt = Number.NEGATIVE_INFINITY
  let suppressedRefusals = 0
  const logRefusedLink = (): void => {
    const at = now()
    if (at - lastRefusedLogAt < refusalLogWindowMs) {
      suppressedRefusals += 1
      return
    }
    deps.logger.debug('jpeg live: link refused', { meta: { suppressed: suppressedRefusals } })
    lastRefusedLogAt = at
    suppressedRefusals = 0
  }

  const sendFrame = (
    req: IncomingMessage,
    res: ServerResponse,
    claims: JpegLiveLinkClaims,
    frame: JpegFrame,
  ): void => {
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(frame.data.length),
      ETag: etagOf(frame.seq),
      'X-Frame-Seq': String(frame.seq),
      'X-Frame-Captured-At': String(frame.capturedAt),
      // A live picture: a shared cache must never serve yesterday's frame.
      'Cache-Control': 'private, no-store',
    })
    // A peer that never drains must not hold a frame in memory for ever: the
    // frame is whole in the socket's buffer or the peer is cut.
    const deadline = setTimeout(() => {
      if (res.writableFinished) return
      deps.logger.warn('jpeg live: peer did not drain', {
        tags: { deviceId: claims.deviceId },
        meta: { bytes: frame.data.length, deadlineMs: writeDeadlineMs },
      })
      res.destroy()
    }, writeDeadlineMs)
    deadline.unref?.()
    const clear = (): void => clearTimeout(deadline)
    res.once('finish', clear)
    res.once('close', clear)
    res.end(req.method === 'HEAD' ? undefined : frame.data)
    logExit(claims, 'frame', { seq: frame.seq, bytes: frame.data.length })
  }

  const handler: DataPlaneHandler = async (req, res) => {
    // The signature is checked FIRST, whatever the method: an unsigned caller
    // learns nothing about the route, not even which methods it takes.
    const secret = await deps.secret()
    const parsed =
      secret === null
        ? null
        : parseVerifiedJpegLiveRequest({ url: req.url ?? '/', secret, nowMs: now() })
    if (parsed === null) {
      // One answer for malformed, unsigned, forged and expired alike: a public
      // route must not be a signature oracle.
      logRefusedLink()
      res.writeHead(404).end()
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end()
      return
    }
    const { claims } = parsed
    const header = req.headers['if-none-match']
    const after = Math.max(parsed.after, seqFromEtag(Array.isArray(header) ? header[0] : header))

    // The peer going away frees its parked waiter at once, instead of at the
    // end of the long poll.
    const gone = new AbortController()
    const onClose = (): void => {
      // `req` also emits `close` when the request is merely consumed: only a
      // dead socket with an unfinished response is a departure.
      if (!res.writableFinished && (res.socket?.destroyed ?? true)) gone.abort()
    }
    req.once('close', onClose)
    res.once('close', onClose)
    try {
      let lease: Lease
      try {
        lease = await leaseFor(claims)
      } catch (err) {
        if (err instanceof JpegLiveRefusedError) {
          logExit(claims, 'refusal', { reason: err.reason })
          res.writeHead(refusalStatus(err), {
            'X-Jpeg-Live-Refusal': err.reason,
            'Retry-After': '5',
            'Cache-Control': 'no-store',
          })
          res.end()
          return
        }
        deps.logger.error('jpeg live: acquiring the producer failed', {
          tags: { deviceId: claims.deviceId },
          meta: { error: errMsg(err) },
        })
        logExit(claims, 'refusal', { reason: 'producer-failed' })
        res.writeHead(503, { 'X-Jpeg-Live-Refusal': 'producer-failed', 'Retry-After': '5' }).end()
        return
      }

      const result = await lease.handle.plane.waitForNext(after, longPollMs, gone.signal)
      lease.lastTouchAt = now()
      if (result.kind === 'aborted') {
        logExit(claims, 'abort')
        return
      }
      if (result.kind === 'frame') {
        sendFrame(req, res, claims, result.frame)
        return
      }
      if (result.kind === 'ended') {
        void dropLease(leaseKey(claims), 'producer-ended')
        logExit(claims, 'refusal', { reason: 'producer-ended' })
        res.writeHead(503, { 'X-Jpeg-Live-Refusal': 'producer-failed', 'Retry-After': '2' }).end()
        return
      }
      // Nothing newer inside the window.
      if (after > 0) {
        logExit(claims, '304')
        res.writeHead(304, { ETag: etagOf(after), 'Cache-Control': 'private, no-store' }).end()
        return
      }
      logExit(claims, '204')
      res.writeHead(204, { 'Cache-Control': 'no-store' }).end()
    } finally {
      req.off('close', onClose)
      res.off('close', onClose)
    }
  }

  return {
    handler,
    leaseCount: () => leases.size,
    dispose: async () => {
      await Promise.all([...leases.keys()].map((key) => dropLease(key, 'shutdown')))
    },
  }
}
