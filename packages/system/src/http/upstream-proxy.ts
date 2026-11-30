/**
 * `ctx.dataPlane.proxy` — the addon-side streaming reverse-proxy to an
 * operator-configured upstream (the user's own backend).
 *
 * It runs INSIDE the addon's data-plane listener, behind the hub's auth: the
 * request it receives is already authenticated, and `req.url` is relative to the
 * served prefix. Everything the hub put on the request is stripped before the
 * upstream sees it, the target address is judged and PINNED by
 * `judgeTarget` (never resolved a second time), and bodies stream both ways.
 */
import {
  request as httpRequest,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import type { DataPlaneHandler, IScopedLogger, UpstreamProxyErrorCode } from '@dominevo/types'
import {
  judgeTarget,
  type ResolveHost,
  type TargetRefusalReason,
} from './upstream-target-policy.js'

export const UPSTREAM_CONNECT_TIMEOUT_MS = 10_000
export const UPSTREAM_IDLE_TIMEOUT_MS = 120_000

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/** Response headers that act on the hub's ORIGIN, not on the upstream's page. */
const ORIGIN_ACTING_RESPONSE_HEADERS = new Set(['set-cookie', 'set-cookie2', 'clear-site-data'])
const FORWARDED_PREFIX = 'x-forwarded-'
/** Credentials the client or the hub attached for the HUB — never for the upstream. */
const CREDENTIAL_HEADERS = new Set(['authorization', 'cookie', 'host', 'content-length'])
/** Every header the hub itself writes (`x-dominevo-dataplane-secret`, `-user`, `-share-*`). */
const HUB_HEADER_PREFIX = 'x-dominevo-'

export interface UpstreamProxyHandlerOptions {
  readonly addonId: string
  readonly logger: IScopedLogger
  readonly target: () => string | null
  /** Default `false`. */
  readonly allowLoopback?: boolean
  readonly idleTimeoutMs?: number
  readonly connectTimeoutMs?: number
  /** Test seam: the hostname resolver. */
  readonly resolve?: ResolveHost
}

const STATUS: Readonly<Record<UpstreamProxyErrorCode, number>> = {
  'backend-not-configured': 503,
  'backend-timeout': 504,
  'backend-unreachable': 502,
  'backend-refused-target': 403,
}

function fail(res: ServerResponse, code: UpstreamProxyErrorCode, reason?: string): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.writeHead(STATUS[code], { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(reason === undefined ? { error: code } : { error: code, reason }))
}

function connectionTokens(headers: IncomingMessage['headers']): Set<string> {
  const raw = headers.connection
  const value = Array.isArray(raw) ? raw.join(',') : (raw ?? '')
  return new Set(
    value
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length > 0),
  )
}

function upstreamRequestHeaders(req: IncomingMessage, host: string): OutgoingHttpHeaders {
  const named = connectionTokens(req.headers)
  const out: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(req.headers)) {
    const lower = name.toLowerCase()
    if (value === undefined) continue
    if (HOP_BY_HOP.has(lower) || named.has(lower) || CREDENTIAL_HEADERS.has(lower)) continue
    if (lower.startsWith(HUB_HEADER_PREFIX) || lower.startsWith(FORWARDED_PREFIX)) continue
    out[lower] = value
  }
  const peer = req.socket.remoteAddress
  if (peer !== undefined) out['x-forwarded-for'] = peer
  out.host = host
  return out
}

function upstreamResponseHeaders(res: IncomingMessage): OutgoingHttpHeaders {
  const named = connectionTokens(res.headers)
  const out: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(res.headers)) {
    const lower = name.toLowerCase()
    if (
      value === undefined ||
      HOP_BY_HOP.has(lower) ||
      named.has(lower) ||
      ORIGIN_ACTING_RESPONSE_HEADERS.has(lower)
    )
      continue
    out[lower] = value
  }
  return out
}

function hasDotSegment(path: string): boolean {
  return path.split('/').some((segment) => {
    let decoded = segment
    try {
      decoded = decodeURIComponent(segment)
    } catch {
      /* judged raw */
    }
    return decoded === '.' || decoded === '..'
  })
}

function joinPath(basePath: string, relative: string): string {
  const base = basePath.replace(/\/+$/, '')
  return `${base}${relative.startsWith('/') ? relative : `/${relative}`}`
}

export function createUpstreamProxyHandler(options: UpstreamProxyHandlerOptions): DataPlaneHandler {
  const idleMs = options.idleTimeoutMs ?? UPSTREAM_IDLE_TIMEOUT_MS
  const connectMs = options.connectTimeoutMs ?? UPSTREAM_CONNECT_TIMEOUT_MS
  const tags = { addonId: options.addonId }

  const refuse = (
    res: ServerResponse,
    reason: TargetRefusalReason | 'path',
    address?: string,
  ): void => {
    options.logger.warn('upstream proxy refused target', {
      tags,
      meta: { reason, ...(address !== undefined ? { address } : {}) },
    })
    fail(res, 'backend-refused-target', reason)
  }

  return async (req, res) => {
    const targetUrl = options.target()
    if (targetUrl === null || targetUrl.trim() === '') {
      options.logger.warn('upstream proxy: backend not configured', { tags })
      fail(res, 'backend-not-configured')
      req.resume()
      return
    }
    const relative = req.url ?? '/'
    const qIdx = relative.indexOf('?')
    const relativePath = qIdx >= 0 ? relative.slice(0, qIdx) : relative
    if (hasDotSegment(relativePath) || relativePath.includes('\\')) {
      refuse(res, 'path')
      req.resume()
      return
    }
    const verdict = await judgeTarget(targetUrl, {
      allowLoopback: options.allowLoopback === true,
      ...(options.resolve !== undefined ? { resolve: options.resolve } : {}),
    })
    if (!verdict.ok) {
      refuse(res, verdict.reason, verdict.address)
      req.resume()
      return
    }
    const { url, pinnedAddress } = verdict
    const isTls = url.protocol === 'https:'
    const send = isTls ? httpsRequest : httpRequest
    const hostname = url.hostname.replace(/^\[|\]$/g, '')
    const path = joinPath(url.pathname, relative)

    let aborted = false
    const upstream = send(
      {
        host: pinnedAddress,
        port: url.port !== '' ? Number(url.port) : isTls ? 443 : 80,
        method: req.method ?? 'GET',
        path,
        headers: upstreamRequestHeaders(req, url.host),
        // SNI and certificate verification stay on the ORIGINAL hostname.
        ...(isTls && isIP(hostname) === 0 ? { servername: hostname } : {}),
      },
      (upRes) => {
        res.writeHead(upRes.statusCode ?? 502, upstreamResponseHeaders(upRes))
        res.flushHeaders()
        // A body that stops short is NOT a finished response: end the client's
        // connection so it sees the cut instead of waiting for bytes forever.
        upRes.on('error', () => res.destroy())
        upRes.on('close', () => {
          if (!upRes.complete) res.destroy()
        })
        upRes.pipe(res)
      },
    )

    const abort = (code: UpstreamProxyErrorCode, detail: string): void => {
      if (aborted) return
      aborted = true
      options.logger.warn(
        res.headersSent ? 'upstream proxy: stream ended' : 'upstream proxy failed',
        {
          tags,
          meta: { code, detail },
        },
      )
      upstream.destroy()
      fail(res, code)
    }

    upstream.on('socket', (socket) => {
      if (!socket.connecting) return
      const timer = setTimeout(() => abort('backend-timeout', 'connect'), connectMs)
      socket.once('connect', () => clearTimeout(timer))
      socket.once('close', () => clearTimeout(timer))
    })
    upstream.setTimeout(idleMs, () => abort('backend-timeout', 'idle'))
    upstream.on('error', (err: NodeJS.ErrnoException) => {
      abort('backend-unreachable', err.code ?? err.message)
    })
    res.on('close', () => {
      if (!res.writableFinished && !upstream.destroyed) upstream.destroy()
    })
    req.pipe(upstream)
  }
}
