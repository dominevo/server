/**
 * Dial hub-main's node-stream route with the hub certificate PINNED
 * (planning#1168).
 *
 * The hub's certificate is self-signed or local-CA and a node holds no trust
 * anchor for it, so chain validation is off and the pin is the authentication:
 * the TLS handshake completes, the peer leaf's SHA-256 is compared with the
 * ticket's `hubCertSha256`, and ONLY THEN is anything written. A mismatch
 * destroys the socket before one HTTP byte (and so before the bearer) leaves.
 * The verified socket is then handed to `ws` (`createConnection`), which sends
 * the upgrade request on it.
 *
 * The bearer travels in a header, never in the URL. The proof of possession is
 * signed with the mesh key through the injected prover; the fingerprint it names
 * is the one actually seen on the socket.
 */
import { isIP } from 'node:net'
import { type TLSSocket, connect as tlsConnect } from 'node:tls'
import type {
  IScopedLogger,
  NodeStreamDialProof,
  NodeStreamRefusalCode,
  NodeStreamRole,
  NodeStreamTicket,
} from '@dominevo/types'
import { WebSocket } from 'ws'
import { NodeStreamSignRefusedError } from './forked-child-signer.js'
import type { NodeStreamProver } from './mesh-dial-identity.js'
import { NODE_STREAM_WS_CLIENT_OPTIONS } from './node-stream-splice.js'

export const NODE_STREAM_HELLO_HEADER = 'x-node-stream-hello'
const DIAL_TIMEOUT_MS = 10_000

export interface PinnedHubDialArgs {
  readonly ticket: NodeStreamTicket
  readonly role: NodeStreamRole
  readonly prove: NodeStreamProver
  readonly logger: IScopedLogger
  readonly nodeId: string
  readonly timeoutMs?: number
  readonly now?: () => number
}

export type PinnedHubDialResult =
  | { readonly kind: 'connected'; readonly ws: WebSocket }
  | {
      readonly kind: 'refused'
      readonly code: NodeStreamRefusalCode
      readonly detail: string
    }

const STATUS_CODES: Readonly<Record<number, NodeStreamRefusalCode>> = {
  401: 'proof-invalid',
  403: 'wrong-role',
  404: 'ticket-unknown',
  410: 'ticket-used',
}

function refused(code: NodeStreamRefusalCode, detail: string): PinnedHubDialResult {
  return { kind: 'refused', code, detail }
}

const normalise = (fingerprint: string): string => fingerprint.replace(/:/g, '').toUpperCase()

/**
 * Is the leaf fingerprint a peer presented one of the hub's pins. The one comparison every
 * dial of the hub's HTTPS listener makes (node streams, the addon bundle pull).
 */
export function hubCertMatchesPins(seen: string | undefined, pins: readonly string[]): boolean {
  if (seen === undefined) return false
  const wanted = normalise(seen)
  return pins.some((pin) => normalise(pin) === wanted)
}

/** TLS connect, no HTTP: resolves once the handshake is done. */
function connectTls(host: string, port: number, timeoutMs: number): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = tlsConnect({
      host,
      port,
      // Chain validation is off ON PURPOSE: the pin below is the check.
      rejectUnauthorized: false,
      ...(isIP(host) === 0 ? { servername: host } : {}),
      ALPNProtocols: ['http/1.1'],
    })
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error(`no TLS handshake within ${timeoutMs} ms`))
    }, timeoutMs)
    socket.once('secureConnect', () => {
      clearTimeout(timer)
      socket.removeAllListeners('error')
      resolve(socket)
    })
    socket.once('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
  })
}

export async function dialPinnedHub(args: PinnedHubDialArgs): Promise<PinnedHubDialResult> {
  const { ticket, role } = args
  const tags = { nodeId: args.nodeId }
  const meta = { sessionId: ticket.sessionId, role }
  const timeoutMs = args.timeoutMs ?? DIAL_TIMEOUT_MS
  let target: URL
  try {
    target = new URL(ticket.url)
  } catch {
    return refused('dial-failed', 'the ticket carries no usable URL')
  }
  const host = target.hostname.replace(/^\[|\]$/g, '')
  const port = target.port === '' ? 443 : Number(target.port)

  let socket: TLSSocket
  try {
    socket = await connectTls(host, port, timeoutMs)
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    args.logger.warn('node stream dial: the hub did not answer', {
      tags,
      meta: { ...meta, reason },
    })
    return refused('dial-failed', `the hub did not answer on ${host}:${port}: ${reason}`)
  }

  const seen = socket.getPeerX509Certificate()?.fingerprint256
  if (seen === undefined || !hubCertMatchesPins(seen, ticket.hubCertSha256)) {
    socket.destroy()
    args.logger.warn('node stream dial: the peer is not the pinned hub, nothing was sent', {
      tags,
      meta,
    })
    return refused('hub-identity-mismatch', `the peer at ${host}:${port} is not the pinned hub`)
  }

  let proof: NodeStreamDialProof
  try {
    proof = await args.prove({
      sessionId: ticket.sessionId,
      role,
      hubCertSha256: seen,
      timestampMs: (args.now ?? Date.now)(),
    })
  } catch (cause) {
    socket.destroy()
    const reason = cause instanceof Error ? cause.message : String(cause)
    args.logger.warn('node stream dial: no proof could be signed, nothing was sent', {
      tags,
      meta: { ...meta, reason },
    })
    // A parent's refusal keeps its own code (rate limit, unknown ticket, wrong runner, or
    // `no-mesh-identity` when it holds no key); `no-mesh-identity` is never a guess for a prover
    // that merely failed (a broken parent link, a bad key): that is a failed dial.
    if (cause instanceof NodeStreamSignRefusedError) {
      return refused(cause.code, `no proof could be signed: ${reason}`)
    }
    return refused('dial-failed', `no proof could be signed: ${reason}`)
  }
  const hello = Buffer.from(JSON.stringify({ role, proof })).toString('base64url')
  const ws = new WebSocket(ticket.url, {
    ...NODE_STREAM_WS_CLIENT_OPTIONS,
    createConnection: () => socket,
    handshakeTimeout: timeoutMs,
    headers: { authorization: `Bearer ${ticket.token}`, [NODE_STREAM_HELLO_HEADER]: hello },
  })
  return new Promise<PinnedHubDialResult>((resolve) => {
    ws.once('open', () => {
      ws.removeAllListeners('error')
      resolve({ kind: 'connected', ws })
    })
    ws.once('unexpected-response', (_req, res) => {
      const status = res.statusCode ?? 0
      res.resume()
      ws.terminate()
      args.logger.warn('node stream dial: the hub refused', { tags, meta: { ...meta, status } })
      resolve(refused(STATUS_CODES[status] ?? 'dial-failed', `the hub answered ${status}`))
    })
    ws.once('error', (err) => {
      ws.terminate()
      args.logger.warn('node stream dial failed', {
        tags,
        meta: { ...meta, reason: err.message },
      })
      resolve(refused('dial-failed', err.message))
    })
  })
}
