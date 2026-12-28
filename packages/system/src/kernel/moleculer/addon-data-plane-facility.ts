/**
 * Kernel side of the addon HTTP **data-plane** (see {@link AddonDataPlane}).
 *
 * Each addon context gets one facility. On the first `serve()`, it binds a
 * `127.0.0.1` HTTP listener IN THE ADDON'S PROCESS and multiplexes registered
 * prefixes → the addon's real `(req, res)` handlers (longest-prefix wins). Every
 * request must carry the per-listener shared secret (injected by the hub's
 * reverse-proxy) — anything else gets 403, so no other local process can reach
 * the listener. The facility reports its live endpoints through a `sink` so the
 * runner can hand them to the hub (which pulls them when it mounts the addon).
 *
 * The addon never sees the secret, the port, or any transport detail — it just
 * streams to `res`. The hub authenticates and reverse-proxies in front.
 */
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { randomBytes } from 'node:crypto'
import { createUpstreamProxyHandler } from '../../http/upstream-proxy.js'
import {
  CONNECTION_END_HEADER,
  CONNECTION_ID_HEADER,
  CONNECTION_OFFER_HEADER,
  DATAPLANE_SECRET_HEADER,
  isAnswerJudgedGate,
  isHubConnectionEnd,
  mediaReachConflict,
} from '@dominevo/types/addon'
import type {
  AddonDataPlane,
  AddonDataPlaneHandle,
  AddonDataPlaneEndpoint,
  DataPlaneDeviceGate,
  DataPlaneHandler,
  DataPlaneMediaReachOptions,
  DataPlaneUpgradeHandler,
  RouteAccess,
  IScopedLogger,
  ShareViewKind,
} from '@dominevo/types'

/** Where the facility publishes the addon's current data-plane endpoints so the
 *  runner can expose them to the hub's pull. */
export interface DataPlaneSink {
  set(addonId: string, endpoints: readonly AddonDataPlaneEndpoint[]): void
}

export interface AddonDataPlaneFacility {
  readonly dataPlane: AddonDataPlane
  /** Close the listener + clear endpoints. Wired to the context disposer chain. */
  dispose(): Promise<void>
}

interface ServedPrefix {
  readonly access: RouteAccess
  readonly handler: DataPlaneHandler
  readonly share?: readonly ShareViewKind[]
  readonly feature?: string
  readonly upgrade?: DataPlaneUpgradeHandler
  readonly frameable?: boolean
  readonly deviceExtension?: boolean
  readonly actsForPerson?: boolean
  readonly deviceGate?: DataPlaneDeviceGate
  readonly mediaReach?: DataPlaneMediaReachOptions
}

function trimSlashes(s: string): string {
  return s.replace(/^\/+/, '').replace(/\/+$/, '')
}

/** On the listener's own answers. A handler's answer keeps the cache header the handler wrote. */
const NO_STORE = { 'cache-control': 'no-store' } as const

export function createAddonDataPlaneFacility(args: {
  readonly addonId: string
  readonly logger: IScopedLogger
  readonly sink?: DataPlaneSink
  /** Bind host — `127.0.0.1` for a hub-local addon (default). Remote agents bind
   *  their reachable interface (deferred — single-hub first). */
  readonly bindHost?: string
}): AddonDataPlaneFacility {
  const bindHost = args.bindHost ?? '127.0.0.1'
  const secret = randomBytes(24).toString('hex')
  const served = new Map<string, ServedPrefix>() // normalized prefix → entry
  let server: Server | null = null
  let baseUrl = ''

  const matchPrefix = (
    req: IncomingMessage,
  ): { prefix: string; entry: ServedPrefix; rest: string } | null => {
    const urlPath = (req.url ?? '/').split('?')[0] ?? '/'
    const normalized = `/${trimSlashes(urlPath)}`
    let best: { prefix: string; entry: ServedPrefix; rest: string } | null = null
    for (const [prefix, entry] of served) {
      const p = `/${prefix}`
      if (normalized === p || normalized.startsWith(`${p}/`)) {
        if (best === null || p.length > `/${best.prefix}`.length) {
          best = { prefix, entry, rest: normalized.slice(p.length) || '/' }
        }
      }
    }
    if (best === null) return null
    // Hand the addon a `req.url` relative to its prefix (`/<rest>?<query>`).
    const original = req.url ?? ''
    const qIdx = original.indexOf('?')
    req.url = best.rest + (qIdx >= 0 ? original.slice(qIdx) : '')
    return best
  }

  const refuseUpgrade = (socket: Duplex, status: string, reason: string): void => {
    args.logger.warn('data-plane upgrade refused', {
      tags: { addonId: args.addonId },
      meta: { reason },
    })
    if (socket.writable) {
      socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    }
    socket.destroy()
  }

  const routeUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (req.headers[DATAPLANE_SECRET_HEADER] !== secret) {
      refuseUpgrade(socket, '403 Forbidden', 'missing or wrong listener secret')
      return
    }
    const best = matchPrefix(req)
    const upgrade = best?.entry.upgrade
    if (best === null || upgrade === undefined) {
      refuseUpgrade(socket, '404 Not Found', 'no websocket endpoint for this path')
      return
    }
    Promise.resolve(upgrade(req, socket, head)).catch((err: unknown) => {
      args.logger.warn('data-plane upgrade handler threw', {
        tags: { addonId: args.addonId },
        meta: {
          prefix: best.prefix,
          error: err instanceof Error ? err.message : String(err),
        },
      })
      socket.destroy()
    })
  }

  /** The hub ends one open connection of a media plane: only it can write these headers. */
  const endConnection = (entry: ServedPrefix, req: IncomingMessage, res: ServerResponse): void => {
    const reason = req.headers[CONNECTION_END_HEADER]
    const connectionId = req.headers[CONNECTION_ID_HEADER]
    const ended =
      entry.mediaReach !== undefined &&
      isHubConnectionEnd(reason) &&
      typeof connectionId === 'string' &&
      entry.mediaReach.end(connectionId, reason)
    res.writeHead(ended ? 204 : 404, NO_STORE).end()
  }

  const route = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.headers[DATAPLANE_SECRET_HEADER] !== secret) {
      res.writeHead(403, NO_STORE).end()
      return
    }
    const best = matchPrefix(req)
    if (best === null) {
      res.writeHead(404, NO_STORE).end()
      return
    }
    if (req.headers[CONNECTION_END_HEADER] !== undefined) {
      endConnection(best.entry, req, res)
      return
    }
    const offered = req.headers[CONNECTION_OFFER_HEADER] !== undefined
    const handler = offered ? best.entry.mediaReach?.offer : best.entry.handler
    if (handler === undefined) {
      res.writeHead(404, NO_STORE).end()
      return
    }
    Promise.resolve(handler(req, res)).catch((err: unknown) => {
      args.logger.warn('data-plane handler threw', {
        meta: {
          prefix: best.prefix,
          error: err instanceof Error ? err.message : String(err),
        },
      })
      if (!res.headersSent) res.writeHead(500, NO_STORE).end()
      // Ending it would make a part look like the whole answer.
      else if (!res.writableEnded) res.destroy()
    })
  }

  const ensureServer = async (): Promise<void> => {
    if (server) return
    const s = createServer((req, res) => route(req, res))
    s.on('upgrade', routeUpgrade)
    await new Promise<void>((resolve, reject) => {
      s.once('error', reject)
      s.listen(0, bindHost, () => resolve())
    })
    const addr = s.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    server = s
    baseUrl = `http://${bindHost}:${port}`
  }

  const publish = (): void => {
    const endpoints: AddonDataPlaneEndpoint[] = [...served.entries()].map(([prefix, entry]) => ({
      prefix,
      access: entry.access,
      baseUrl,
      secret,
      ...(entry.share !== undefined ? { share: entry.share } : {}),
      ...(entry.feature !== undefined ? { feature: entry.feature } : {}),
      ...(entry.upgrade !== undefined ? { websocket: true } : {}),
      ...(entry.frameable === true ? { frameable: true } : {}),
      ...(entry.deviceExtension === true ? { deviceExtension: true } : {}),
      ...(entry.actsForPerson === true ? { actsForPerson: true } : {}),
      ...(entry.deviceGate !== undefined ? { deviceGate: entry.deviceGate } : {}),
      ...(entry.mediaReach !== undefined ? { mediaReach: true } : {}),
    }))
    args.sink?.set(args.addonId, endpoints)
  }

  const dataPlane: AddonDataPlane = {
    proxy: (options) =>
      dataPlane.serve({
        prefix: options.prefix,
        access: options.access,
        ...(options.feature !== undefined ? { feature: options.feature } : {}),
        ...(options.deviceExtension === true ? { deviceExtension: true } : {}),
        ...(options.deviceGate !== undefined ? { deviceGate: options.deviceGate } : {}),
        handler: createUpstreamProxyHandler({
          addonId: args.addonId,
          logger: args.logger,
          target: options.target,
          allowLoopback: options.allowLoopback === true,
          ...(options.idleTimeoutMs !== undefined ? { idleTimeoutMs: options.idleTimeoutMs } : {}),
        }),
      }),
    serve: async (options) => {
      const prefix = trimSlashes(options.prefix)
      if (prefix.length === 0) throw new Error('dataPlane.serve: a non-empty prefix is required')
      if (options.websocket === true && options.upgrade === undefined) {
        throw new Error('dataPlane.serve: websocket: true requires an upgrade handler')
      }
      // A device gate judges a PRINCIPAL; a public plane has none, so the gate would be
      // silently skipped. Refused here, before a listener exists for it.
      if (options.deviceGate !== undefined && options.access === 'public') {
        throw new Error(
          `dataPlane.serve: '${prefix}' declares deviceGate '${options.deviceGate}' and access 'public' — a gated plane needs a caller`,
        )
      }
      // An upgrade has no answer whose camera could be read, so such a gate would decide nothing.
      if (
        options.deviceGate !== undefined &&
        options.websocket === true &&
        isAnswerJudgedGate(options.deviceGate)
      ) {
        throw new Error(
          `dataPlane.serve: '${prefix}' declares deviceGate '${options.deviceGate}' and websocket: this gate is judged on an HTTP answer`,
        )
      }
      const conflict = options.mediaReach === undefined ? null : mediaReachConflict(options)
      if (conflict !== null) {
        throw new Error(
          `dataPlane.serve: '${prefix}' declares mediaReach together with ${conflict}`,
        )
      }
      await ensureServer()
      served.set(prefix, {
        access: options.access,
        handler: options.handler,
        ...(options.share !== undefined ? { share: options.share } : {}),
        ...(options.feature !== undefined ? { feature: options.feature } : {}),
        ...(options.websocket === true ? { upgrade: options.upgrade } : {}),
        ...(options.frameable === true ? { frameable: true } : {}),
        ...(options.deviceExtension === true ? { deviceExtension: true } : {}),
        ...(options.actsForPerson === true ? { actsForPerson: true } : {}),
        ...(options.deviceGate !== undefined ? { deviceGate: options.deviceGate } : {}),
        ...(options.mediaReach !== undefined ? { mediaReach: options.mediaReach } : {}),
      })
      publish()
      args.logger.info('data-plane endpoint served', {
        meta: { prefix, access: options.access, baseUrl },
      })
      const handle: AddonDataPlaneHandle = {
        baseUrl,
        prefix,
        dispose: async () => {
          served.delete(prefix)
          publish()
        },
      }
      return handle
    },
  }

  const dispose = async (): Promise<void> => {
    served.clear()
    args.sink?.set(args.addonId, [])
    if (server) {
      const s = server
      server = null
      await new Promise<void>((resolve) => s.close(() => resolve()))
    }
  }

  return { dataPlane, dispose }
}
