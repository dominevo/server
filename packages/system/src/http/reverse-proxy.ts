/**
 * Transport-agnostic reverse-proxy from the hub to an addon's `127.0.0.1`
 * data-plane listener. Operates on RAW Node http objects (`request.raw` /
 * `reply.raw`) so `@dominevo/server/system` stays free of any HTTP-framework dependency.
 *
 * The hub authenticates first (its existing scoped-token / admin / cookie logic),
 * then hands the raw request+response here. We forward method + headers (incl.
 * `Range`) + body upstream — injecting the per-listener shared secret so the addon
 * accepts the call — and pipe the upstream response straight back (status +
 * headers + body), so `Content-Range`, backpressure and client-disconnect are all
 * native. No bytes are buffered; nothing crosses the cap channel.
 */
import {
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
  type OutgoingHttpHeaders,
} from 'node:http'
import type { Duplex } from 'node:stream'
import {
  DATAPLANE_SECRET_HEADER,
  type IScopedLogger,
  isHubOwnedRequestHeader,
  MEDIA_DEVICE_HEADER,
} from '@dominevo/types'
import {
  discardRequestBody,
  type DiscardLimits,
  type StartDiscardTimer,
} from './discard-request-body.js'
import { loggablePath } from './loggable-path.js'

/** What the client is told in place of an answer the hub refused. */
export interface AnswerRefusal {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

/**
 * Asked once per answer, with its status and headers and before any of it reaches the client:
 * `null` relays it, a refusal replaces it. A judge that throws refuses the answer.
 */
export type AnswerJudge = (
  status: number,
  headers: Readonly<IncomingHttpHeaders>,
) => AnswerRefusal | null

export interface ReverseProxyOptions {
  /** Addon listener base, e.g. `http://127.0.0.1:54123`. */
  readonly baseUrl: string
  /** Per-listener shared secret injected so the addon trusts the request. */
  readonly secret: string
  /**
   * Who the hub verified, in the headers it alone writes; empty when it verified nobody. Required,
   * so no caller can forward a request without saying it: the client's own copies are dropped here.
   */
  readonly principalHeaders: Readonly<Record<string, string>>
  /** Upstream path INCLUDING any query string, leading-slashed (`/7/seg.m4s?x=1`). */
  readonly upstreamPath: string
  readonly clientReq: IncomingMessage
  readonly clientRes: ServerResponse
  /**
   * Body already consumed by the host HTTP framework. When present, replay it
   * explicitly instead of piping the now-ended raw request stream.
   */
  readonly replayBody?: Buffer
  /**
   * The endpoint serves HTML the hub's own pages frame (D1133). A data-plane
   * reply bypasses the D425 frame policy, so the upstream's `X-Frame-Options`
   * and CSP `frame-ancestors` are dropped and `frame-ancestors 'self'` set.
   */
  readonly frameable?: boolean
  /** The plane's per-answer gate; absent for a plane that is judged on its address or not at all. */
  readonly judgeAnswer?: AnswerJudge
  /**
   * The answer depends on who asked. It is never left storable by a shared cache, and a private
   * one keys it on the credential.
   */
  readonly personal?: boolean
  /** Names a client that was cut because its request body outlived an early answer. */
  readonly logger?: IScopedLogger
  /** How far a request body is still taken after an early answer; {@link EARLY_ANSWER_DISCARD_LIMITS} when absent. */
  readonly discardLimits?: DiscardLimits
  /** Test seam: arms the discard limits' timers. */
  readonly startDiscardTimer?: StartDiscardTimer
}

/**
 * How far a client's request body is still taken once the upstream has answered WITHOUT reading
 * it all (a refusal: too large, not allowed). The hub authenticated the caller before proxying,
 * so these bound what one signed-in request can hold: one client socket, no memory, and no
 * upstream connection (it is closed as soon as it has answered).
 */
export const EARLY_ANSWER_DISCARD_LIMITS: DiscardLimits = {
  // Ten seconds of silence: twice the default idle keep-alive, so a sender that stalls on a
  // bad link for a few seconds still gets its answer, and one that parked the socket does not.
  idleMs: 10_000,
  // Two minutes, under the five a server gives any request to arrive whole by default: a
  // refused upload may never hold a connection longer than an accepted one could.
  maxMs: 120_000,
  // 256 MB carries a short clip sent where a picture was expected, at about 17 Mbit/s within
  // the two minutes. Past it the sender is cut: the bytes cost CPU only, but not without end.
  maxBytes: 256 * 1024 * 1024,
}

const UNJUDGED_ANSWER: AnswerRefusal = {
  status: 500,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify({ error: 'Internal server error' }),
}

const outliveKeepAlive = (): void => undefined

const FRAME_ANCESTORS_SELF = "frame-ancestors 'self'"

/** Rewrite the framing policy of one reply: drop the upstream's, state the hub's. */
export function frameableResponseHeaders(headers: OutgoingHttpHeaders): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {}
  let csp: string | undefined
  for (const [name, value] of Object.entries(headers)) {
    if (name === 'x-frame-options') continue
    if (name === 'content-security-policy') {
      csp = Array.isArray(value) ? value.join('; ') : String(value ?? '')
      continue
    }
    out[name] = value
  }
  const kept = (csp ?? '')
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d.length > 0 && !/^frame-ancestors(\s|$)/i.test(d))
  out['content-security-policy'] = [...kept, FRAME_ANCESTORS_SELF].join('; ')
  return out
}

/**
 * The upstream's response headers, minus the CORS policy, which belongs to the
 * EDGE (D707). The hub stamps its allowlist verdict on `clientRes` with
 * `setHeader` before hijacking, and Node merges those into `writeHead` — so an
 * upstream `access-control-*` header would OVERRIDE the hub's answer: the
 * authenticated file-server's `*` reached a refused origin this way. `Vary` is
 * merged rather than replaced, so the edge's `Origin` survives an upstream
 * `Accept-Encoding`.
 */
export function edgeOwnedResponseHeaders(
  upRes: IncomingMessage,
  clientRes: ServerResponse,
): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(upRes.headers)) {
    if (value === undefined) continue
    const lower = name.toLowerCase()
    if (lower.startsWith('access-control-')) continue
    // Between the addon and the hub only.
    if (lower === MEDIA_DEVICE_HEADER) continue
    out[lower] = value
  }
  const edgeVary = clientRes.getHeader('vary')
  const upVary = out['vary']
  if (typeof edgeVary === 'string' && edgeVary.length > 0 && upVary !== undefined) {
    const tokens = new Set<string>()
    const merged: string[] = []
    for (const part of [edgeVary, String(upVary)].join(',').split(',')) {
      const token = part.trim()
      if (token.length === 0 || tokens.has(token.toLowerCase())) continue
      tokens.add(token.toLowerCase())
      merged.push(token)
    }
    out['vary'] = merged.join(', ')
  }
  return out
}

/** What makes one request a person's and not another's: the bearer, or the session cookie. */
const CREDENTIAL_HEADERS = ['Authorization', 'Cookie'] as const

/** The headers of an answer that belongs to the person who asked, with the same lifetime. */
export function personalResponseHeaders(headers: OutgoingHttpHeaders): OutgoingHttpHeaders {
  const kept = String(headers['cache-control'] ?? '')
    .split(',')
    .map((d) => d.trim())
    .filter((d) => d.length > 0 && !/^(public|private|s-maxage(=.*)?)$/i.test(d))
  const vary = String(headers['vary'] ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v.length > 0)
  const known = new Set(vary.map((v) => v.toLowerCase()))
  return {
    ...headers,
    'cache-control': ['private', ...kept].join(', '),
    vary: [...vary, ...CREDENTIAL_HEADERS.filter((h) => !known.has(h.toLowerCase()))].join(', '),
  }
}

/** Reverse-proxy one request to an addon data-plane listener. Fire-and-forget:
 *  the caller must `reply.hijack()` (or otherwise stop the framework from also
 *  responding) before calling this, since we drive `clientRes` directly. */
export function proxyToUpstream(opts: ReverseProxyOptions): void {
  const { baseUrl, secret, upstreamPath, clientReq, clientRes, replayBody } = opts
  const base = new URL(baseUrl)

  const headers: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(clientReq.headers)) {
    if (!isHubOwnedRequestHeader(name)) headers[name] = value
  }
  Object.assign(headers, opts.principalHeaders)
  // The upstream is a different host:port — drop the inbound Host and any
  // hop-by-hop framing we shouldn't replay, then stamp the trust secret.
  delete headers.host
  delete headers.connection
  delete headers['content-length']
  if (replayBody !== undefined) {
    // A replayed body is sent whole under its length. The client's own framing must go with
    // its own: a request that carries both a length and `transfer-encoding: chunked` is refused
    // by the upstream's parser with an empty 400.
    delete headers['transfer-encoding']
    // `trailer` belongs to that framing too: node throws on it when the body has a length, and
    // the client, already hijacked from the framework, would never be answered.
    delete headers.trailer
    headers['content-length'] = replayBody.byteLength
  }
  headers[DATAPLANE_SECRET_HEADER] = secret

  // The upstream's answer was relayed whole. From here an upstream failure is not the client's
  // business: nothing more is written to an answer that is already complete.
  let answered = false

  /**
   * The upstream answered before the client finished sending (a refusal). Two clients must both
   * be served (planning#1525). One reads only once it has sent everything: it gets a reset in
   * place of the answer unless its body is still taken to the end. The other stops sending when
   * it sees the refusal and waits for the answer to END: it must be given that end at once, also
   * when the answer has no declared length and ends with a last chunk.
   *
   * So the answer is ended at once and the body is taken afterwards. The upstream cannot be the
   * one taking it: a request whose response has ended is never told its socket drained, so the
   * pipe stops for good at the first backpressure. The upstream is closed (it has said all it
   * had to say, and an aborted body is the truth) and the rest is dropped here, within the limits.
   *
   * What Node does with a response that finished before its request: on a connection that is
   * kept, nothing, the request goes on arriving and the next one follows it. On a connection
   * that is to be closed (the upstream's answer said so) it calls
   * `socket.destroySoon()` at once, and the kernel resets a peer that is still writing. For the
   * time of the discard that call is held back: the answer is already whole on the wire, last
   * chunk included, and the close it asked for is made when the body is over. Holding the close
   * rather than half-closing is deliberate: a TLS connection cannot be read once its writing
   * side was shut. The one answer this delays is one that ends only with the connection.
   */
  const takeRestOfBody = (): void => {
    clientReq.unpipe(upstream)
    upstream.destroy()
    const socket = clientReq.socket
    const closeSoon = socket.destroySoon.bind(socket)
    let closeAsked = false
    socket.destroySoon = (): void => {
      closeAsked = true
    }
    // A request whose response has finished is no longer told that its connection closed: the
    // client leaving would look like silence, and be reported as a cut when the limit passed.
    const clientLeft = (): void => {
      clientReq.destroy()
    }
    socket.once('close', clientLeft)
    // The server arms its idle keep-alive clock when a response finishes. A request that listens
    // to `timeout` is not closed by it: the discard limits are the ones that cut this body.
    clientReq.on('timeout', outliveKeepAlive)
    discardRequestBody({
      stream: clientReq,
      limits: opts.discardLimits ?? EARLY_ANSWER_DISCARD_LIMITS,
      ...(opts.startDiscardTimer !== undefined ? { startTimer: opts.startDiscardTimer } : {}),
      onExit: ({ exit, bytes }) => {
        socket.destroySoon = closeSoon
        socket.off('close', clientLeft)
        clientReq.off('timeout', outliveKeepAlive)
        // The client left: there is nothing to close.
        if (exit === 'closed') return
        if (exit === 'ended') {
          // The body is over: a connection that was to be closed is closed now, a kept one stays.
          if (closeAsked) closeSoon()
          return
        }
        opts.logger?.warn('data-plane proxy: cut a request body that outlived its answer', {
          meta: {
            exit,
            discardedBytes: bytes,
            status: clientRes.statusCode,
            path: loggablePath(clientReq.url),
          },
        })
        // The body never ended, so this connection can carry nothing else.
        socket.destroy()
      },
    })
    // Unpiping left the request paused; the discard is now its only reader.
    clientReq.resume()
    clientRes.end()
  }

  const judged = (upRes: IncomingMessage): AnswerRefusal | null => {
    if (opts.judgeAnswer === undefined) return null
    try {
      return opts.judgeAnswer(upRes.statusCode ?? 502, upRes.headers)
    } catch (err: unknown) {
      opts.logger?.warn('data-plane proxy: the answer could not be judged, refused', {
        meta: {
          error: err instanceof Error ? err.message : String(err),
          path: loggablePath(clientReq.url),
        },
      })
      return UNJUDGED_ANSWER
    }
  }

  const upstream = httpRequest(
    {
      protocol: base.protocol,
      hostname: base.hostname,
      port: base.port,
      method: clientReq.method ?? 'GET',
      path: upstreamPath,
      headers,
    },
    (upRes) => {
      const refusal = judged(upRes)
      if (refusal !== null) {
        answered = true
        upstream.destroy()
        clientRes.writeHead(refusal.status, {
          ...refusal.headers,
          'content-length': Buffer.byteLength(refusal.body),
          // The request body may still be arriving; this connection carries nothing else then.
          ...(replayBody === undefined && !clientReq.complete ? { connection: 'close' } : {}),
        })
        clientRes.end(clientReq.method === 'HEAD' ? undefined : refusal.body)
        return
      }
      const edgeHeaders = edgeOwnedResponseHeaders(upRes, clientRes)
      const upHeaders = opts.personal === true ? personalResponseHeaders(edgeHeaders) : edgeHeaders
      clientRes.writeHead(
        upRes.statusCode ?? 502,
        opts.frameable === true ? frameableResponseHeaders(upHeaders) : upHeaders,
      )
      // A body that stops short is not a finished answer: cut the client, or it waits for ever.
      upRes.on('error', () => clientRes.destroy())
      upRes.on('close', () => {
        if (!upRes.complete) clientRes.destroy()
      })
      upRes.pipe(clientRes, { end: false })
      upRes.on('end', () => {
        answered = true
        // The usual order: the request was sent whole before the answer ended.
        if (replayBody !== undefined || clientReq.complete) clientRes.end()
        else takeRestOfBody()
      })
    },
  )

  upstream.on('error', (err) => {
    if (answered) return
    // Part of the answer is out: words added to it would end it as if it were whole.
    if (clientRes.headersSent) {
      clientRes.destroy()
      return
    }
    clientRes.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    clientRes.end(JSON.stringify({ error: 'data-plane upstream error', detail: String(err) }))
  })

  // Tear the upstream down only if the CLIENT disconnects BEFORE we finish — so
  // we don't keep reading a file nobody is consuming. Tying this to the request
  // stream's `close` would fire immediately for an already-consumed GET and kill
  // the upstream before it responds ("socket hang up").
  clientRes.on('close', () => {
    if (!clientRes.writableFinished && !upstream.destroyed) upstream.destroy()
  })

  if (replayBody !== undefined) {
    upstream.end(replayBody)
  } else {
    // Forward streaming bodies that Fastify did not consume (media uploads,
    // GET/HEAD, and custom content types).
    clientReq.pipe(upstream)
  }
}

export interface UpgradeProxyOptions {
  /** Addon listener base, e.g. `http://127.0.0.1:54123`. */
  readonly baseUrl: string
  readonly secret: string
  /** Upstream path INCLUDING any query string, leading-slashed. */
  readonly upstreamPath: string
  readonly clientReq: IncomingMessage
  readonly socket: Duplex
  readonly head: Buffer
  /** The principal headers the HUB wrote from the verified credential (`x-dominevo-*`). */
  readonly principalHeaders: Readonly<Record<string, string>>
  readonly logger: IScopedLogger
  /** The addon the upgrade is for, tagged on every log line. */
  readonly addonId: string
  /** The addon answered, and it is no `101`: this never becomes a socket. */
  readonly onRefused?: () => void
}

/** A client reads the answer to a refused upgrade within this; then its socket is destroyed. */
export const REFUSED_UPGRADE_GRACE_MS = 2_000

const RELAY_DROPPED_HEADERS = new Set(['transfer-encoding', 'connection', 'content-length'])

function rawHead(statusLine: string, rawHeaders: readonly string[]): string {
  let out = `${statusLine}\r\n`
  for (let i = 0; i + 1 < rawHeaders.length; i += 2)
    out += `${rawHeaders[i]}: ${rawHeaders[i + 1]}\r\n`
  return `${out}\r\n`
}

function refuseSocket(socket: Duplex, status: string): void {
  if (socket.writable) {
    socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  }
  socket.destroy()
}

/**
 * Carry one WebSocket upgrade to an addon's loopback data-plane listener
 * (D1133). The hub has already authenticated. Every client `x-dominevo-*`
 * header is dropped (the hub's own words are the only ones the addon may
 * trust), then the listener secret and the principal headers are written.
 * On `101` the raw sockets are piped both ways, each side's error or close
 * tearing down the other; any other answer is relayed as HTTP, and the socket
 * is destroyed after {@link REFUSED_UPGRADE_GRACE_MS} whatever the client does.
 */
export function proxyUpgradeToUpstream(opts: UpgradeProxyOptions): void {
  const { baseUrl, secret, upstreamPath, clientReq, socket, head, principalHeaders } = opts
  const base = new URL(baseUrl)
  const headers: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(clientReq.headers)) {
    const lower = name.toLowerCase()
    if (lower.startsWith('x-dominevo-') || lower === 'host') continue
    headers[lower] = value
  }
  Object.assign(headers, principalHeaders)
  headers[DATAPLANE_SECRET_HEADER] = secret

  const tags = { addonId: opts.addonId }
  const upstream = httpRequest({
    protocol: base.protocol,
    hostname: base.hostname,
    port: base.port,
    method: clientReq.method ?? 'GET',
    path: upstreamPath,
    headers,
  })

  const teardown = (): void => {
    if (!upstream.destroyed) upstream.destroy()
    if (!socket.destroyed) socket.destroy()
  }
  socket.on('error', teardown)
  socket.on('close', teardown)

  upstream.on('upgrade', (upRes, upSocket, upHead) => {
    const close = (): void => {
      if (!upSocket.destroyed) upSocket.destroy()
      if (!socket.destroyed) socket.destroy()
    }
    upSocket.on('error', close)
    upSocket.on('close', close)
    socket.write(
      rawHead(
        `HTTP/1.1 ${upRes.statusCode ?? 101} ${upRes.statusMessage ?? ''}`.trimEnd(),
        upRes.rawHeaders,
      ),
    )
    if (upHead.length > 0) socket.write(upHead)
    if (head.length > 0) upSocket.write(head)
    upSocket.pipe(socket)
    socket.pipe(upSocket)
  })

  upstream.on('response', (upRes) => {
    opts.logger.warn('data-plane upgrade: upstream did not switch protocols', {
      tags,
      meta: { status: upRes.statusCode },
    })
    opts.onRefused?.()
    if (socket.writable) {
      // The client has this long to read the reply, and is not waited for after it.
      const cut = setTimeout(() => socket.destroy(), REFUSED_UPGRADE_GRACE_MS)
      socket.once('close', () => clearTimeout(cut))
      // The body arrives decoded, so the upstream's framing headers no longer
      // describe it: the reply is close-delimited instead.
      const kept: string[] = []
      for (let i = 0; i + 1 < upRes.rawHeaders.length; i += 2) {
        const name = upRes.rawHeaders[i] ?? ''
        if (RELAY_DROPPED_HEADERS.has(name.toLowerCase())) continue
        kept.push(name, upRes.rawHeaders[i + 1] ?? '')
      }
      kept.push('Connection', 'close')
      socket.write(
        rawHead(`HTTP/1.1 ${upRes.statusCode ?? 502} ${upRes.statusMessage ?? ''}`.trimEnd(), kept),
      )
      upRes.pipe(socket)
      upRes.on('error', () => socket.destroy())
    } else {
      upRes.resume()
      socket.destroy()
    }
  })

  upstream.on('error', (err) => {
    opts.logger.warn('data-plane upgrade: upstream unreachable', {
      tags,
      meta: { error: err.message },
    })
    refuseSocket(socket, '502 Bad Gateway')
  })

  upstream.end()
}
