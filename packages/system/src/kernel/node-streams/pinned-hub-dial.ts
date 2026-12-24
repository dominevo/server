/**
 * Dial hub-main's node-stream route with the hub certificate PINNED
 * (planning#1168).
 *
 * The hub's certificate is self-signed or local-CA and a node holds no trust
 * anchor for it, so chain validation is off and the pin is the authentication:
 * the TLS handshake completes, the peer leaf's SHA-256 is compared with the
 * ticket's `hubCertSha256`, and ONLY THEN is anything written. A mismatch
 * destroys the socket before one HTTP byte (and so before the bearer) leaves.
 * The upgrade request is created FIRST and owns the socket while it is still
 * connecting, but is held open (`ws`'s `finishRequest`): its headers leave only
 * after the pin and the proof. Handing `ws` a socket that is already connected is
 * not an option: signing a proof takes a round trip in a forked addon, the hub's
 * TLS 1.3 session tickets arrive meanwhile, and Node 24.24 destroys a request
 * given a socket with unread bytes ("socket hang up", planning#1456).
 *
 * The bearer travels in a header, never in the URL. The proof of possession is
 * signed with the mesh key through the injected prover; the fingerprint it names
 * is the one actually seen on the socket.
 */
import type { ClientRequest } from 'node:http'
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
/** The whole dial: TLS, the proof and the hub's answer. Under the ticket's life (15 s). */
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

/** Start the TLS connection to the hub; nothing is written on it but the handshake. */
function startTls(host: string, port: number): TLSSocket {
  const socket = tlsConnect({
    host,
    port,
    // Chain validation is off ON PURPOSE: the pin is the check.
    rejectUnauthorized: false,
    ...(isIP(host) === 0 ? { servername: host } : {}),
    ALPNProtocols: ['http/1.1'],
  })
  // The request reports a socket error once it has adopted the socket, one tick from now; an
  // error before that must not be an uncaught exception.
  socket.on('error', () => undefined)
  return socket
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

  const socket = startTls(host, port)
  let request: ClientRequest | null = null
  const ws = new WebSocket(ticket.url, {
    ...NODE_STREAM_WS_CLIENT_OPTIONS,
    createConnection: () => socket,
    // No `handshakeTimeout`: it does not fire on a socket made here. `dialTimer` is the bound.
    // Held: `sendUpgrade` below ends it, and until then not one HTTP byte is written.
    finishRequest: (req) => {
      request = req
    },
  })

  return new Promise<PinnedHubDialResult>((resolve) => {
    let secured = false
    /** What the dial is waiting for, to name it when the bound runs out. */
    let waitingFor = 'TLS handshake'
    let settled = false
    const settle = (result: PinnedHubDialResult): void => {
      if (settled) return
      settled = true
      clearTimeout(dialTimer)
      resolve(result)
    }
    /** Give the dial up. Settles first: tearing the socket down makes `ws` report an error too. */
    const abandon = (
      code: NodeStreamRefusalCode,
      detail: string,
      message: string,
      extra: Readonly<Record<string, unknown>> = {},
    ): void => {
      if (settled) return
      args.logger.warn(message, { tags, meta: { ...meta, ...extra } })
      settle(refused(code, detail))
      socket.destroy()
      ws.terminate()
    }
    const noAnswer = (reason: string): void =>
      abandon(
        'dial-failed',
        `the hub did not answer on ${host}:${port}: ${reason}`,
        'node stream dial: the hub did not answer',
        { reason },
      )
    const dialTimer = setTimeout(() => {
      const reason = `no ${waitingFor} within ${timeoutMs} ms`
      if (!secured) noAnswer(reason)
      else abandon('dial-failed', reason, 'node stream dial timed out', { reason })
    }, timeoutMs)

    const sendUpgrade = async (): Promise<void> => {
      const seen = socket.getPeerX509Certificate()?.fingerprint256
      if (seen === undefined || !hubCertMatchesPins(seen, ticket.hubCertSha256)) {
        abandon(
          'hub-identity-mismatch',
          `the peer at ${host}:${port} is not the pinned hub`,
          'node stream dial: the peer is not the pinned hub, nothing was sent',
        )
        return
      }
      waitingFor = 'signed proof'
      let proof: NodeStreamDialProof
      try {
        proof = await args.prove({
          sessionId: ticket.sessionId,
          role,
          hubCertSha256: seen,
          timestampMs: (args.now ?? Date.now)(),
        })
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : String(cause)
        // A parent's refusal keeps its own code (rate limit, unknown ticket, wrong runner, or
        // `no-mesh-identity` when it holds no key); `no-mesh-identity` is never a guess for a prover
        // that merely failed (a broken parent link, a bad key): that is a failed dial.
        abandon(
          cause instanceof NodeStreamSignRefusedError ? cause.code : 'dial-failed',
          `no proof could be signed: ${reason}`,
          'node stream dial: no proof could be signed, nothing was sent',
          { reason },
        )
        return
      }
      // The hub may have gone, or the dial run out of time, while the proof was being signed.
      if (settled || request === null) return
      const hello = Buffer.from(JSON.stringify({ role, proof })).toString('base64url')
      request.setHeader('authorization', `Bearer ${ticket.token}`)
      request.setHeader(NODE_STREAM_HELLO_HEADER, hello)
      request.end()
      waitingFor = 'answer to the upgrade'
    }

    socket.once('secureConnect', () => {
      secured = true
      sendUpgrade().catch((cause: unknown) => {
        const reason = cause instanceof Error ? cause.message : String(cause)
        abandon(
          'dial-failed',
          `the upgrade could not be sent: ${reason}`,
          'node stream dial: the upgrade could not be sent',
          { reason },
        )
      })
    })
    ws.once('open', () => {
      ws.off('error', onError)
      settle({ kind: 'connected', ws })
    })
    ws.once('unexpected-response', (_req, res) => {
      const status = res.statusCode ?? 0
      res.resume()
      abandon(
        STATUS_CODES[status] ?? 'dial-failed',
        `the hub answered ${status}`,
        'node stream dial: the hub refused',
        { status },
      )
    })
    // Stays attached until the socket opens: an abandoned dial makes `ws` emit one more error.
    const onError = (err: Error): void => {
      if (!secured) noAnswer(err.message)
      else abandon('dial-failed', err.message, 'node stream dial failed', { reason: err.message })
    }
    ws.on('error', onError)
  })
}
