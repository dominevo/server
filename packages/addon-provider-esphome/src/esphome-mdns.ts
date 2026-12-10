import { createSocket } from 'node:dgram'
import { isIP } from 'node:net'
import { networkInterfaces } from 'node:os'

/**
 * Resolves a `.local` board name with one multicast-DNS A query (D952 seam: the
 * wire library gets a plain address). The container's OS resolver has no mDNS,
 * so a hand-typed `.local` host would otherwise never connect. The query goes
 * out from an ephemeral port, so the answer comes back as unicast and no
 * multicast membership is needed. Nothing is cached: every connect attempt
 * resolves again, so a DHCP change is picked up on reconnect.
 */

const MDNS_GROUP = '224.0.0.251'
const MDNS_PORT = 5353
const TYPE_A = 1
const CLASS_IN = 1
export const MDNS_RESOLVE_TIMEOUT_MS = 3_000

/** The slice of a UDP socket the resolver uses; tests hand in a fake. */
export interface MdnsSocket {
  onMessage(handler: (msg: Buffer) => void): void
  onError(handler: (err: Error) => void): void
  send(msg: Buffer, port: number, address: string, cb: (err: Error | null) => void): void
  close(): void
}

export interface MdnsResolveOptions {
  readonly timeoutMs?: number
  /** One socket per local address; `undefined` means the system default interface. */
  readonly createSocket?: (localAddress: string | undefined) => MdnsSocket
  /** The local IPv4 addresses to ask on; defaults to every non-internal one. */
  readonly localAddresses?: () => readonly string[]
}

const MAX_LABEL_BYTES = 63
const MAX_NAME_BYTES = 255

/** A `.local` name that could not be turned into an address; names the host. */
export class MdnsResolveError extends Error {
  readonly hostname: string
  constructor(hostname: string, detail: string) {
    super(`mDNS could not resolve '${hostname}': ${detail}`)
    this.name = 'MdnsResolveError'
    this.hostname = hostname
  }
}

export function isMdnsHostname(host: string): boolean {
  return isIP(host) === 0 && host.toLowerCase().replace(/\.$/, '').endsWith('.local')
}

function encodeName(hostname: string): Buffer {
  const parts: Buffer[] = []
  for (const label of hostname.replace(/\.$/, '').split('.')) {
    const bytes = Buffer.from(label, 'utf8')
    if (bytes.length === 0 || bytes.length > MAX_LABEL_BYTES) {
      throw new MdnsResolveError(
        hostname,
        `a label is empty or longer than ${MAX_LABEL_BYTES} bytes`,
      )
    }
    parts.push(Buffer.from([bytes.length]), bytes)
  }
  parts.push(Buffer.from([0]))
  const encoded = Buffer.concat(parts)
  if (encoded.length > MAX_NAME_BYTES) {
    throw new MdnsResolveError(hostname, `the name is longer than ${MAX_NAME_BYTES} bytes`)
  }
  return encoded
}

export function buildAQuery(hostname: string): Buffer {
  const header = Buffer.alloc(12)
  header.writeUInt16BE(1, 4) // one question
  const tail = Buffer.alloc(4)
  tail.writeUInt16BE(TYPE_A, 0)
  tail.writeUInt16BE(CLASS_IN, 2)
  return Buffer.concat([header, encodeName(hostname), tail])
}

/** Reads a (possibly compressed) name at `offset`; returns it and the offset after it. */
function readName(buf: Buffer, offset: number): { name: string; next: number } {
  const labels: string[] = []
  let pos = offset
  let next = -1
  for (let hops = 0; hops < 32; hops++) {
    const len = buf.readUInt8(pos)
    if (len === 0) {
      return { name: labels.join('.'), next: next === -1 ? pos + 1 : next }
    }
    if ((len & 0xc0) === 0xc0) {
      if (next === -1) next = pos + 2
      pos = ((len & 0x3f) << 8) | buf.readUInt8(pos + 1)
      continue
    }
    labels.push(buf.toString('utf8', pos + 1, pos + 1 + len))
    pos += 1 + len
  }
  throw new Error('name compression loop')
}

/** The first A record in `msg` owned by `hostname`, or null. Malformed packets yield null. */
export function parseAAnswer(msg: Buffer, hostname: string): string | null {
  try {
    const wanted = hostname.toLowerCase().replace(/\.$/, '')
    const qd = msg.readUInt16BE(4)
    const rr = msg.readUInt16BE(6) + msg.readUInt16BE(8) + msg.readUInt16BE(10)
    let pos = 12
    for (let i = 0; i < qd; i++) pos = readName(msg, pos).next + 4
    for (let i = 0; i < rr; i++) {
      const owner = readName(msg, pos)
      const type = msg.readUInt16BE(owner.next)
      const rdLength = msg.readUInt16BE(owner.next + 8)
      const data = owner.next + 10
      if (data + rdLength > msg.length) return null
      if (type === TYPE_A && rdLength === 4 && owner.name.toLowerCase() === wanted) {
        return `${msg[data]}.${msg[data + 1]}.${msg[data + 2]}.${msg[data + 3]}`
      }
      pos = data + rdLength
    }
  } catch {
    return null
  }
  return null
}

function realSocket(localAddress: string | undefined): MdnsSocket {
  const socket = createSocket({ type: 'udp4' })
  let bound = false
  return {
    onMessage: (handler) => {
      socket.on('message', handler)
    },
    onError: (handler) => {
      socket.on('error', handler)
    },
    send: (msg, port, address, cb) => {
      const transmit = (): void => {
        socket.send(msg, port, address, (err) => cb(err))
      }
      if (bound || localAddress === undefined) {
        transmit()
        return
      }
      bound = true
      socket.bind(0, localAddress, () => {
        try {
          socket.setMulticastInterface(localAddress)
        } catch (err: unknown) {
          cb(err instanceof Error ? err : new Error(String(err)))
          return
        }
        transmit()
      })
    },
    close: () => {
      try {
        socket.close()
      } catch {
        // already closed
      }
    },
  }
}

function nonInternalIpv4(): readonly string[] {
  const addresses: string[] = []
  for (const infos of Object.values(networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family === 'IPv4' && !info.internal) addresses.push(info.address)
    }
  }
  return addresses
}

/**
 * Resolves `hostname` to an IPv4 address, or rejects with {@link MdnsResolveError}.
 * The query goes out on every non-internal IPv4 interface; the first valid answer
 * wins and every socket is closed exactly once.
 */
export function resolveMdnsHost(
  hostname: string,
  options: MdnsResolveOptions = {},
): Promise<string> {
  const timeoutMs = options.timeoutMs ?? MDNS_RESOLVE_TIMEOUT_MS
  let query: Buffer
  try {
    query = buildAQuery(hostname)
  } catch (err: unknown) {
    return Promise.reject(err)
  }
  const found = (options.localAddresses ?? nonInternalIpv4)()
  const locals: readonly (string | undefined)[] = found.length > 0 ? found : [undefined]
  const make = options.createSocket ?? realSocket
  const sockets = locals.map((local) => make(local))
  return new Promise<string>((resolve, reject) => {
    let settled = false
    let failed = 0
    const settle = (finish: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      for (const socket of sockets) socket.close()
      finish()
    }
    const oneFailed = (detail: string): void => {
      failed += 1
      if (failed === sockets.length) settle(() => reject(new MdnsResolveError(hostname, detail)))
    }
    const timer = setTimeout(
      () =>
        settle(() => reject(new MdnsResolveError(hostname, `no answer within ${timeoutMs} ms`))),
      timeoutMs,
    )
    for (const socket of sockets) {
      let dead = false
      const fail = (detail: string): void => {
        if (dead) return
        dead = true
        oneFailed(detail)
      }
      socket.onMessage((msg) => {
        if (settled) return
        const address = parseAAnswer(msg, hostname)
        if (address !== null) settle(() => resolve(address))
      })
      socket.onError((err) => fail(err.message))
      socket.send(query, MDNS_PORT, MDNS_GROUP, (err) => {
        if (err !== null) fail(err.message)
      })
    }
  })
}
