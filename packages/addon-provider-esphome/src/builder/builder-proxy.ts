import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { connect, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import {
  errMsg,
  type DataPlaneHandler,
  type DataPlaneUpgradeHandler,
  type IScopedLogger,
} from '@dominevo/types'
import type { BuilderActivityKind } from './builder-activity.js'
import { buildUpstreamHeaders } from './builder-args.js'

export interface BuilderProxyDeps {
  /** The builder's socket, started on demand; rejects when it cannot start. */
  readonly ensureRunning: () => Promise<string>
  readonly begin: (kind: BuilderActivityKind) => () => void
  readonly logger: IScopedLogger
}

export interface BuilderProxy {
  readonly handler: DataPlaneHandler
  readonly upgrade: DataPlaneUpgradeHandler
}

/** Upstream frame policy is dropped: the hub sets `frame-ancestors 'self'` itself (D1133). */
const DROPPED_RESPONSE_HEADERS = new Set(['x-frame-options', 'content-security-policy-report-only'])

function frameSafe(headers: IncomingMessage['headers']): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || DROPPED_RESPONSE_HEADERS.has(name)) continue
    if (name === 'content-security-policy') {
      const kept = (Array.isArray(value) ? value : [value])
        .map((v) =>
          v
            .split(';')
            .filter((d) => !d.trim().toLowerCase().startsWith('frame-ancestors'))
            .join(';'),
        )
        .filter((v) => v.trim().length > 0)
      if (kept.length > 0) out[name] = kept
      continue
    }
    out[name] = value
  }
  return out
}

function refuse(socket: Duplex, status: string): void {
  if (socket.writable) {
    socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  }
  socket.destroy()
}

/**
 * Forwards the data plane's HTTP and WebSocket upgrades to the builder's unix socket (D1134).
 * The hub has already authenticated and authorised the caller; this side only adds what the
 * builder needs (the mount prefix, a Host it accepts) and withholds what it must not see.
 */
export function createBuilderProxy(deps: BuilderProxyDeps): BuilderProxy {
  const warn = (message: string, err: unknown): void =>
    deps.logger.warn(message, {
      tags: { addonId: 'provider-esphome' },
      meta: { error: errMsg(err) },
    })

  const handler: DataPlaneHandler = async (req, res: ServerResponse) => {
    const release = deps.begin('request')
    let socketPath: string
    try {
      socketPath = await deps.ensureRunning()
    } catch (err) {
      release()
      warn('ESPHome Builder is unavailable', err)
      res.writeHead(503, { 'content-type': 'text/plain' }).end('The ESPHome Builder could not start.')
      return
    }
    await new Promise<void>((resolve) => {
      const upstream = httpRequest(
        {
          socketPath,
          method: req.method,
          path: req.url,
          headers: buildUpstreamHeaders(req.headers),
          agent: false,
        },
        (upRes) => {
          res.writeHead(upRes.statusCode ?? 502, frameSafe(upRes.headers))
          upRes.pipe(res)
          upRes.once('end', resolve)
          upRes.once('error', resolve)
        },
      )
      upstream.once('error', (err) => {
        warn('ESPHome Builder request failed', err)
        if (!res.headersSent) res.writeHead(502).end()
        else res.destroy()
        resolve()
      })
      res.once('close', () => {
        upstream.destroy()
        resolve()
      })
      req.pipe(upstream)
    }).finally(release)
  }

  const upgrade: DataPlaneUpgradeHandler = async (req: IncomingMessage, socket: Duplex, head) => {
    const release = deps.begin('socket')
    let released = false
    const releaseOnce = (): void => {
      if (released) return
      released = true
      release()
    }
    let socketPath: string
    try {
      socketPath = await deps.ensureRunning()
    } catch (err) {
      warn('ESPHome Builder is unavailable for an upgrade', err)
      refuse(socket, '503 Service Unavailable')
      releaseOnce()
      return
    }
    const upstream: Socket = connect(socketPath)
    const closeBoth = (): void => {
      upstream.destroy()
      socket.destroy()
      releaseOnce()
    }
    upstream.once('connect', () => {
      const headers = buildUpstreamHeaders(req.headers)
      const lines = [`${req.method ?? 'GET'} ${req.url ?? '/'} HTTP/1.1`]
      for (const [name, value] of Object.entries(headers)) {
        for (const v of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${v}`)
      }
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`)
      if (head.length > 0) upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    upstream.once('error', (err) => {
      warn('ESPHome Builder upgrade failed', err)
      refuse(socket, '502 Bad Gateway')
      releaseOnce()
    })
    // A WebSocket peer that half-closes is gone: do not wait for a FIN that never comes.
    for (const end of [upstream, socket]) {
      end.once('end', closeBoth)
      end.once('close', closeBoth)
    }
    socket.once('error', closeBoth)
  }

  return { handler, upgrade }
}
