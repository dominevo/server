import * as net from 'node:net'

/** Where a route's front forwards a connection: the tunnel, an upstream proxy, or straight out. */
export interface FrontUpstream {
  connect(host: string, port: number): Promise<net.Socket>
}

const CONNECT_TIMEOUT_MS = 15_000

/** Reads exact byte counts or a delimited head from a socket, keeping what it over-reads. */
export class ByteReader {
  private buffer: Buffer = Buffer.alloc(0)
  private error: Error | undefined
  private ended = false
  private waiter: (() => void) | undefined

  constructor(private readonly socket: net.Socket) {
    socket.on('data', this.onData)
    socket.once('error', this.onError)
    socket.once('close', this.onEnd)
    socket.once('end', this.onEnd)
  }

  private readonly onData = (chunk: Buffer): void => {
    this.buffer = Buffer.concat([this.buffer, chunk])
    this.wake()
  }
  private readonly onError = (err: Error): void => {
    this.error = err
    this.wake()
  }
  private readonly onEnd = (): void => {
    this.ended = true
    this.wake()
  }
  private wake(): void {
    const w = this.waiter
    this.waiter = undefined
    w?.()
  }

  private async until(ready: () => boolean): Promise<void> {
    while (!ready()) {
      if (this.error) throw this.error
      if (this.ended) throw new Error('connection closed')
      await new Promise<void>((resolve) => {
        this.waiter = resolve
      })
    }
  }

  async take(n: number): Promise<Buffer> {
    await this.until(() => this.buffer.length >= n)
    const out = this.buffer.subarray(0, n)
    this.buffer = this.buffer.subarray(n)
    return out
  }

  /** Everything up to and including the delimiter, within `maxBytes`. */
  async takeUntil(delimiter: string, maxBytes: number): Promise<Buffer> {
    const needle = Buffer.from(delimiter)
    let at = -1
    await this.until(() => {
      at = this.buffer.indexOf(needle)
      if (at < 0 && this.buffer.length > maxBytes) throw new Error('header too large')
      return at >= 0
    })
    return this.take(at + needle.length)
  }

  /** Stop reading; the bytes already read but not taken are returned. */
  detach(): Buffer {
    this.socket.off('data', this.onData)
    this.socket.off('error', this.onError)
    this.socket.off('close', this.onEnd)
    this.socket.off('end', this.onEnd)
    const rest = this.buffer
    this.buffer = Buffer.alloc(0)
    return rest
  }
}

function openSocket(host: string, port: number): Promise<net.Socket> {
  return new Promise<net.Socket>((resolve, reject) => {
    const socket = net.connect({ host, port })
    const fail = (err: Error): void => {
      socket.destroy()
      reject(err)
    }
    socket.setTimeout(CONNECT_TIMEOUT_MS, () =>
      fail(new Error(`connect to ${host}:${port} timed out`)),
    )
    socket.once('error', fail)
    socket.once('connect', () => {
      socket.setTimeout(0)
      socket.off('error', fail)
      resolve(socket)
    })
  })
}

/** Straight out through this node's own line. */
export const directUpstream: FrontUpstream = {
  connect: (host, port) => openSocket(host, port),
}

export interface UpstreamAuth {
  readonly username?: string
  readonly password?: string
}

const SOCKS_REPLY_TEXT: Readonly<Record<number, string>> = {
  1: 'general failure',
  2: 'not allowed by the ruleset',
  3: 'network unreachable',
  4: 'host unreachable',
  5: 'connection refused',
  7: 'command not supported',
  8: 'address type not supported',
}

function socksAddress(host: string, port: number): Buffer {
  const portBytes = Buffer.alloc(2)
  portBytes.writeUInt16BE(port)
  const ipv = net.isIP(host)
  if (ipv === 4) {
    return Buffer.concat([Buffer.from([1, ...host.split('.').map(Number)]), portBytes])
  }
  if (ipv === 6) {
    // Remote DNS is the point of the front: an IPv6 literal is rare, send it as a name.
    return Buffer.concat([Buffer.from([3, host.length]), Buffer.from(host), portBytes])
  }
  const name = Buffer.from(host)
  if (name.length > 255) throw new Error('host name too long')
  return Buffer.concat([Buffer.from([3, name.length]), name, portBytes])
}

/** A SOCKS5 client with remote DNS (the name travels to the proxy). */
export function socks5Upstream(
  endpoint: () => { readonly host: string; readonly port: number } | null,
  auth: UpstreamAuth = {},
): FrontUpstream {
  return {
    connect: async (host, port) => {
      const at = endpoint()
      if (at === null) throw new Error('the route has no upstream right now')
      const socket = await openSocket(at.host, at.port)
      const reader = new ByteReader(socket)
      try {
        const withAuth = auth.username !== undefined && auth.password !== undefined
        socket.write(Buffer.from(withAuth ? [5, 2, 0, 2] : [5, 1, 0]))
        const choice = await reader.take(2)
        if (choice[0] !== 5) throw new Error('the upstream does not speak SOCKS5')
        if (choice[1] === 2 && withAuth) {
          const user = Buffer.from(auth.username ?? '')
          const pass = Buffer.from(auth.password ?? '')
          socket.write(
            Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]),
          )
          const status = await reader.take(2)
          if (status[1] !== 0) throw new Error('the upstream proxy refused the credentials')
        } else if (choice[1] !== 0) {
          throw new Error('the upstream proxy wants an authentication this route does not have')
        }
        socket.write(Buffer.concat([Buffer.from([5, 1, 0]), socksAddress(host, port)]))
        const head = await reader.take(4)
        if (head[1] !== 0) {
          throw new Error(
            `the upstream could not connect: ${SOCKS_REPLY_TEXT[head[1] ?? 1] ?? `code ${head[1]}`}`,
          )
        }
        const atyp = head[3]
        if (atyp === 1) await reader.take(6)
        else if (atyp === 4) await reader.take(18)
        else {
          const nameLength = (await reader.take(1))[0] ?? 0
          await reader.take(nameLength + 2)
        }
        const rest = reader.detach()
        if (rest.length > 0) socket.unshift(rest)
        return socket
      } catch (err: unknown) {
        reader.detach()
        socket.destroy()
        throw err
      }
    },
  }
}

/** An HTTP CONNECT client (an upstream http proxy, Basic credentials when given). */
export function httpConnectUpstream(
  endpoint: () => { readonly host: string; readonly port: number } | null,
  auth: UpstreamAuth = {},
): FrontUpstream {
  return {
    connect: async (host, port) => {
      const at = endpoint()
      if (at === null) throw new Error('the route has no upstream right now')
      const socket = await openSocket(at.host, at.port)
      const reader = new ByteReader(socket)
      try {
        const target = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`
        const credentials =
          auth.username !== undefined && auth.password !== undefined
            ? `Proxy-Authorization: Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString('base64')}\r\n`
            : ''
        socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${credentials}\r\n`)
        const head = (await reader.takeUntil('\r\n\r\n', 16_384)).toString('latin1')
        const status = /^HTTP\/1\.[01] (\d{3})/.exec(head)?.[1]
        if (status !== '200')
          throw new Error(`the upstream proxy answered ${status ?? 'garbage'} to CONNECT`)
        const rest = reader.detach()
        if (rest.length > 0) socket.unshift(rest)
        return socket
      } catch (err: unknown) {
        reader.detach()
        socket.destroy()
        throw err
      }
    },
  }
}
