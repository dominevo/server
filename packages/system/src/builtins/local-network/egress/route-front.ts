import * as net from 'node:net'
import type { EgressLogger } from './egress-logger.js'
import { ByteReader, type FrontUpstream } from './upstreams.js'

export type FrontDecision =
  | { readonly allow: true }
  | { readonly allow: false; readonly reason: string }

export interface RouteFrontOptions {
  readonly name: string
  /** The upstream of the moment (the tunnel's current port, the proxy, or the node's own line). */
  readonly upstream: () => FrontUpstream
  /** The fail-closed point: asked on EVERY connection. */
  readonly decide: () => FrontDecision
  readonly logger: EgressLogger
  /** Gap between two logged refusals. Default one minute. */
  readonly refusalLogEveryMs?: number
  /** How long a client may take to complete the SOCKS5 / HTTP handshake. Default five seconds. */
  readonly handshakeTimeoutMs?: number
}

/** A client that connects and never says what it wants is cut after this long. */
export const HANDSHAKE_TIMEOUT_MS = 5_000

const SOCKS_NOT_ALLOWED = 2
const SOCKS_GENERAL_FAILURE = 1

function socksReply(code: number): Buffer {
  return Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0])
}

/** Parse `host:port` of an HTTP CONNECT target, bracketed IPv6 included. */
function parseConnectTarget(target: string): { host: string; port: number } | null {
  const match = /^\[([^\]]+)\]:(\d{1,5})$/.exec(target) ?? /^([^:]+):(\d{1,5})$/.exec(target)
  if (match === null) return null
  const port = Number(match[2])
  const host = match[1] ?? ''
  if (host.length === 0 || port < 1 || port > 65535) return null
  return { host, port }
}

/**
 * The loopback front of one route: SOCKS5 (remote DNS) and HTTP CONNECT on `127.0.0.1:<port>`.
 * The port is kept for the controller's life: it survives a restart (`close()` is the end of it). The front is where the route FAILS CLOSED: a connection is
 * refused whenever `decide()` says no, so a consumer holding an old URL cannot leak. No proxy
 * authentication on loopback: an open loopback egress grants nothing the node's own line does not.
 */
export class RouteFront {
  private server: net.Server | undefined
  private readonly active = new Set<net.Socket>()
  private lastRefusalLogAt = 0
  private suppressedRefusals = 0
  private refused = 0
  private forwarded = 0
  private readonly handshakes = new Map<net.Socket, ReturnType<typeof setTimeout>>()
  private readonly timedOut = new Set<net.Socket>()

  constructor(private readonly opts: RouteFrontOptions) {}

  get port(): number | null {
    const addr = this.server?.address()
    return typeof addr === 'object' && addr !== null ? addr.port : null
  }

  get counters(): { readonly refused: number; readonly forwarded: number } {
    return { refused: this.refused, forwarded: this.forwarded }
  }

  /** Idempotent: a second call answers the port already bound (it is kept for the controller's life). */
  listen(): Promise<number> {
    if (this.server !== undefined && this.port !== null) return Promise.resolve(this.port)
    return new Promise<number>((resolve, reject) => {
      const server = net.createServer((socket) => void this.onConnection(socket))
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        server.on('error', (err) =>
          this.opts.logger.warn(`route front "${this.opts.name}": ${err.message}`),
        )
        this.server = server
        resolve(this.port ?? 0)
      })
    })
  }

  /** Cut every open connection (the route stopped being allowed: nothing keeps flowing). */
  closeActive(): void {
    for (const socket of this.active) socket.destroy()
    this.active.clear()
  }

  async close(): Promise<void> {
    this.closeActive()
    const server = this.server
    this.server = undefined
    if (server === undefined) return
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  private track(socket: net.Socket): void {
    this.active.add(socket)
    socket.once('close', () => this.active.delete(socket))
  }

  private logRefusal(reason: string): void {
    this.refused += 1
    const now = Date.now()
    if (now - this.lastRefusalLogAt < (this.opts.refusalLogEveryMs ?? 60_000)) {
      this.suppressedRefusals += 1
      return
    }
    this.lastRefusalLogAt = now
    const more =
      this.suppressedRefusals > 0 ? ` (+${this.suppressedRefusals} more since the last line)` : ''
    this.suppressedRefusals = 0
    this.opts.logger.warn(`route front "${this.opts.name}" refused a connection: ${reason}${more}`)
  }

  private armHandshake(client: net.Socket): void {
    const timer = setTimeout(() => {
      this.handshakes.delete(client)
      this.timedOut.add(client)
      this.opts.logger.debug(
        `route front "${this.opts.name}": a client did not complete the handshake in time, cut`,
      )
      client.destroy()
    }, this.opts.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS)
    timer.unref()
    this.handshakes.set(client, timer)
    client.once('close', () => this.handshakeDone(client))
  }

  /** The request is read: from here the upstream connect has its own bounds. */
  private handshakeDone(client: net.Socket): void {
    const timer = this.handshakes.get(client)
    if (timer !== undefined) clearTimeout(timer)
    this.handshakes.delete(client)
  }

  private async onConnection(client: net.Socket): Promise<void> {
    this.track(client)
    this.armHandshake(client)
    client.on('error', () => client.destroy())
    const reader = new ByteReader(client)
    try {
      const first = await reader.take(1)
      if (first[0] === 5) await this.socks5(client, reader)
      else await this.httpConnect(client, reader, first)
    } catch (err: unknown) {
      reader.detach()
      client.destroy()
      if (this.timedOut.delete(client)) return
      this.opts.logger.debug(
        `route front "${this.opts.name}": connection dropped (${err instanceof Error ? err.message : String(err)})`,
      )
    }
  }

  private async socks5(client: net.Socket, reader: ByteReader): Promise<void> {
    const methodCount = (await reader.take(1))[0] ?? 0
    const methods = await reader.take(methodCount)
    if (!methods.includes(0)) {
      client.end(Buffer.from([5, 0xff]))
      reader.detach()
      return
    }
    client.write(Buffer.from([5, 0]))
    const head = await reader.take(4)
    if (head[1] !== 1) {
      client.end(socksReply(7))
      reader.detach()
      return
    }
    const atyp = head[3]
    let host: string
    if (atyp === 1) host = [...(await reader.take(4))].join('.')
    else if (atyp === 4) {
      const raw = await reader.take(16)
      const groups: string[] = []
      for (let i = 0; i < 16; i += 2) groups.push(raw.readUInt16BE(i).toString(16))
      host = groups.join(':')
    } else if (atyp === 3) {
      const length = (await reader.take(1))[0] ?? 0
      host = (await reader.take(length)).toString('utf8')
    } else {
      client.end(socksReply(8))
      reader.detach()
      return
    }
    const port = (await reader.take(2)).readUInt16BE(0)
    this.handshakeDone(client)

    const decision = this.opts.decide()
    if (!decision.allow) {
      this.logRefusal(decision.reason)
      client.end(socksReply(SOCKS_NOT_ALLOWED))
      reader.detach()
      return
    }
    let upstream: net.Socket
    try {
      upstream = await this.opts.upstream().connect(host, port)
    } catch (err: unknown) {
      this.opts.logger.debug(
        `route front "${this.opts.name}": ${host}:${port} not reached (${err instanceof Error ? err.message : String(err)})`,
      )
      client.end(socksReply(SOCKS_GENERAL_FAILURE))
      reader.detach()
      return
    }
    // The route may have been closed while the upstream was connecting.
    if (!this.opts.decide().allow) {
      upstream.destroy()
      this.logRefusal('the route stopped being allowed while connecting')
      client.end(socksReply(SOCKS_NOT_ALLOWED))
      reader.detach()
      return
    }
    client.write(socksReply(0))
    this.splice(client, reader, upstream)
  }

  private async httpConnect(client: net.Socket, reader: ByteReader, first: Buffer): Promise<void> {
    const rest = await reader.takeUntil('\r\n\r\n', 16_384)
    const head = Buffer.concat([first, rest]).toString('latin1')
    const line = head.split('\r\n')[0] ?? ''
    const match = /^CONNECT (\S+) HTTP\/1\.[01]$/.exec(line)
    const target = match?.[1] === undefined ? null : parseConnectTarget(match[1])
    if (target === null) {
      client.end('HTTP/1.1 501 Not Implemented\r\nConnection: close\r\n\r\n')
      reader.detach()
      return
    }
    this.handshakeDone(client)
    const decision = this.opts.decide()
    if (!decision.allow) {
      this.logRefusal(decision.reason)
      client.end(
        `HTTP/1.1 403 Forbidden\r\nConnection: close\r\nX-Egress-Refused: ${encodeURIComponent(decision.reason)}\r\n\r\n`,
      )
      reader.detach()
      return
    }
    let upstream: net.Socket
    try {
      upstream = await this.opts.upstream().connect(target.host, target.port)
    } catch (err: unknown) {
      this.opts.logger.debug(
        `route front "${this.opts.name}": ${target.host}:${target.port} not reached (${err instanceof Error ? err.message : String(err)})`,
      )
      client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n')
      reader.detach()
      return
    }
    if (!this.opts.decide().allow) {
      upstream.destroy()
      this.logRefusal('the route stopped being allowed while connecting')
      client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      reader.detach()
      return
    }
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    this.splice(client, reader, upstream)
  }

  private splice(client: net.Socket, reader: ByteReader, upstream: net.Socket): void {
    this.forwarded += 1
    this.track(upstream)
    const pending = reader.detach()
    if (pending.length > 0) upstream.write(pending)
    upstream.on('error', () => client.destroy())
    client.on('error', () => upstream.destroy())
    client.once('close', () => upstream.destroy())
    upstream.once('close', () => client.destroy())
    client.pipe(upstream)
    upstream.pipe(client)
  }
}
