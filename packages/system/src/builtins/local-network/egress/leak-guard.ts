import * as net from 'node:net'
import * as tls from 'node:tls'
import type { RouteVerdict } from '@dominevo/types'
import type { FrontUpstream } from './upstreams.js'

/** Two independent echo services: a single one failing, or lying, must not decide a verdict. */
export const DEFAULT_ECHO_URLS: readonly [string, string] = [
  'https://api.ipify.org',
  'https://icanhazip.com',
]

const MAX_ECHO_BYTES = 4096

/**
 * Ask one echo service for the address it sees, through `upstream`. A failure of any kind is `null`:
 * a failed lookup is never a stale value and never a verdict (D393).
 */
export async function lookupIp(
  upstream: FrontUpstream,
  echoUrl: string,
  timeoutMs = 10_000,
): Promise<string | null> {
  let url: URL
  try {
    url = new URL(echoUrl)
  } catch {
    return null
  }
  const secure = url.protocol === 'https:'
  const port = url.port === '' ? (secure ? 443 : 80) : Number(url.port)
  let raw: net.Socket | undefined
  let socket: net.Socket | undefined
  const timer = new Promise<null>((resolve) => {
    setTimeout(() => {
      socket?.destroy()
      raw?.destroy()
      resolve(null)
    }, timeoutMs).unref()
  })
  const work = (async (): Promise<string | null> => {
    raw = await upstream.connect(url.hostname, port)
    socket = secure ? tls.connect({ socket: raw, servername: url.hostname }) : raw
    socket.write(
      `GET ${url.pathname || '/'} HTTP/1.0\r\nHost: ${url.host}\r\nAccept: text/plain\r\nConnection: close\r\n\r\n`,
    )
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of socket) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
      chunks.push(buf)
      size += buf.length
      if (size > MAX_ECHO_BYTES) return null
    }
    const text = Buffer.concat(chunks).toString('latin1')
    const split = text.indexOf('\r\n\r\n')
    if (split < 0 || !/^HTTP\/1\.[01] 200/.test(text)) return null
    const body = text.slice(split + 4).trim()
    return net.isIP(body) === 0 ? null : body
  })().catch(() => null)
  try {
    return await Promise.race([work, timer])
  } finally {
    socket?.destroy()
    raw?.destroy()
  }
}

/**
 * The address both echo services agree on, or `null`. Any failure or any disagreement is `null`:
 * the caller cannot tell which of the two was right, so it must not pretend to know.
 */
export async function agreedIp(
  upstream: FrontUpstream,
  urls: readonly [string, string],
  timeoutMs?: number,
): Promise<string | null> {
  const [a, b] = await Promise.all([
    lookupIp(upstream, urls[0], timeoutMs),
    lookupIp(upstream, urls[1], timeoutMs),
  ])
  return a !== null && a === b ? a : null
}

export type LeakCheck = 'leak' | 'ok' | 'unknown'

/**
 * Compare a route's exit address with the node's direct one. Equal means the traffic is not leaving
 * through the route. A missing address is `unknown`, never a verdict.
 */
export function evaluateLeak(ips: {
  readonly exitIp: string | null
  readonly directIp: string | null
}): LeakCheck {
  const exit = ips.exitIp?.trim()
  const direct = ips.directIp?.trim()
  if (!exit || !direct) return 'unknown'
  return exit === direct ? 'leak' : 'ok'
}

/**
 * The verdict after a check. `unknown` never revokes and never grants: a flaky echo service must
 * not flip a route that was `ok`, and must not open one that was never proven.
 */
export function nextVerdict(previous: RouteVerdict, check: LeakCheck): RouteVerdict {
  return check === 'unknown' ? previous : check
}
