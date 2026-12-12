/**
 * Node streams (planning#1168) — a long-lived duplex BYTE session between an
 * addon on one node and an addon on another.
 *
 * `ctx.peerBytes` (D613) stops at the node boundary on purpose. This is the
 * facility that crosses it: Moleculer carries only a one-shot ticket, each end
 * dials the hub's HTTPS port with a WebSocket, and hub-main splices the two
 * sockets. The session is generic binary: nothing here knows about terminals.
 *
 * Consent is D613's: the node addon OFFERS (from a cap method it already
 * gates), the peer OPENS the offer. Nothing is reachable that was not offered.
 *
 * Not a frame pipe. Bytes cross hub-main, so the primitive is bounded for
 * interactive sessions (see the constants), never for media.
 */
import type { Duplex } from 'node:stream'
import { z } from 'zod'

/** A ticket, once minted, is redeemable for this long. */
export const NODE_STREAM_TICKET_TTL_MS = 15_000

/** An offer not opened within this long is swept. */
export const NODE_STREAM_OFFER_TTL_MS = 30_000

/** Outstanding offers per addon process; swept on mint. */
export const NODE_STREAM_MAX_OUTSTANDING_OFFERS = 16

/** Concurrent sessions that touch one node. */
export const NODE_STREAM_MAX_SESSIONS_PER_NODE = 8

/** Concurrent sessions through hub-main. */
export const NODE_STREAM_MAX_SESSIONS = 32

/** `ws` `maxPayload`; a larger frame ends the session `frame-too-large` (close 1009). */
export const NODE_STREAM_MAX_FRAME_BYTES = 1024 * 1024

/** No byte either way for this long ends the session `idle-timeout`. */
export const NODE_STREAM_IDLE_MS = 15 * 60_000

/** A write not drained within this long ends the session `stalled`. */
export const NODE_STREAM_STALL_MS = 30_000

/** WS ping cadence. */
export const NODE_STREAM_PING_INTERVAL_MS = 30_000

/** A pong later than this after a ping ends the session `peer-lost`. */
export const NODE_STREAM_PONG_TIMEOUT_MS = 10_000

/** Bytes per `write()` into the socket. */
export const NODE_STREAM_WRITE_CHUNK_BYTES = 64 * 1024

/**
 * How far the dialling end's clock and the hub's may differ before a
 * proof-of-possession is refused (`proof-expired`).
 */
export const NODE_STREAM_PROOF_MAX_SKEW_MS = 30_000

export const NodeStreamRoleSchema = z.enum(['opener', 'offerer'])
export type NodeStreamRole = z.infer<typeof NodeStreamRoleSchema>

/**
 * A reference to something a node addon is willing to serve. NOT a dial
 * credential: the opener hands it to the hub, which mints the real tickets.
 */
export const NodeStreamOfferSchema = z.object({
  offerId: z.string().min(1),
  /** The node the offering addon runs on. An offer always names its node. */
  nodeId: z.string().min(1),
  addonId: z.string().min(1),
  /** What the session is FOR, a kind (`net-terminal`), not free text. */
  purpose: z.string().min(1),
  expiresAtMs: z.number().int().nonnegative(),
})
export type NodeStreamOffer = z.infer<typeof NodeStreamOfferSchema>

/**
 * What one end needs to dial hub-main. `token` is a bearer secret (a declared
 * secret field, never logged, never put in a URL).
 */
export const NodeStreamTicketSchema = z.object({
  /** `wss://<hub>/…` — the kernel route. */
  url: z.string().min(1),
  token: z.string().min(1),
  /**
   * SHA-256 of the leaf certificate(s) the hub listener serves. The dialler
   * checks the peer certificate against this BEFORE any HTTP byte, so no ticket
   * byte is written to an unpinned peer. An empty list would pin nothing.
   */
  hubCertSha256: z.array(z.string().min(1)).min(1),
  sessionId: z.string().min(1),
  expiresAtMs: z.number().int().nonnegative(),
})
export type NodeStreamTicket = z.infer<typeof NodeStreamTicketSchema>

/**
 * Proof the dialling end holds its node's mesh private key: it signs
 * `(sessionId, role, hubCertSha256 it verified, timestampMs)`. The hub checks
 * the signature against that node's recorded mesh leaf (not revoked) and the
 * timestamp against {@link NODE_STREAM_PROOF_MAX_SKEW_MS} BEFORE it consumes the
 * ticket — a token that leaks is useless without the key.
 */
export const NodeStreamDialProofSchema = z.object({
  sessionId: z.string().min(1),
  role: NodeStreamRoleSchema,
  /** The leaf fingerprint the dialler actually saw on the TLS socket. */
  hubCertSha256: z.string().min(1),
  timestampMs: z.number().int().nonnegative(),
  /**
   * The dialling node's mesh leaf certificate (PEM). The hub registry records a
   * leaf by FINGERPRINT, not by key, so the leaf travels with the proof: the hub
   * accepts it only when its SHA-256 fingerprint is a recorded, non-revoked leaf
   * of the ticket's node, then verifies the signature with its public key.
   */
  leafPem: z.string().min(1),
  /** Base64 signature (ECDSA P-256 / SHA-256, IEEE-P1363) over the canonical encoding of the four fields above. */
  signature: z.string().min(1),
})
export type NodeStreamDialProof = z.infer<typeof NodeStreamDialProofSchema>

/** The kernel action `$node-streams.dial` the hub sends to the offering node. */
export const NodeStreamDialInstructionSchema = z.object({
  offerId: z.string().min(1),
  addonId: z.string().min(1),
  sessionId: z.string().min(1),
  ticket: NodeStreamTicketSchema,
})
export type NodeStreamDialInstruction = z.infer<typeof NodeStreamDialInstructionSchema>

/** What a dialling end presents to the hub route to redeem its ticket. */
export const NodeStreamRedeemRequestSchema = z.object({
  token: z.string().min(1),
  role: NodeStreamRoleSchema,
  proof: NodeStreamDialProofSchema,
})
export type NodeStreamRedeemRequest = z.infer<typeof NodeStreamRedeemRequestSchema>

export const NodeStreamRefusalCodeSchema = z.enum([
  'node-offline',
  'node-unsupported',
  'same-node',
  'offer-unknown',
  'offer-expired',
  'offer-used',
  'offer-exhausted',
  'node-sessions-exhausted',
  'sessions-exhausted',
  'caller-required',
  'hub-identity-mismatch',
  'no-mesh-identity',
  'dial-failed',
  'ticket-unknown',
  'ticket-used',
  'ticket-expired',
  'wrong-role',
  'proof-invalid',
  'proof-expired',
  'peer-never-dialled',
])
export type NodeStreamRefusalCode = z.infer<typeof NodeStreamRefusalCodeSchema>

export type NodeStreamEndReason =
  | 'closed-local'
  | 'closed-remote'
  | 'idle-timeout'
  | 'stalled'
  | 'peer-lost'
  | 'peer-never-dialled'
  | 'frame-too-large'
  | 'node-offline'
  | 'shutdown'
  | 'error'

export interface NodeStreamEnd {
  readonly reason: NodeStreamEndReason
  readonly bytesIn: number
  readonly bytesOut: number
  readonly durationMs: number
}

/**
 * A live session: a binary duplex. Delivered only after the hub reported
 * `spliced`, so both ends are connected. The stream is handed over with no
 * reader attached (D597): nothing flows until the consumer reads.
 */
export interface NodeStreamSession {
  readonly sessionId: string
  readonly stream: Duplex
  /** Ends the session; idempotent. */
  end(reason?: Extract<NodeStreamEndReason, 'closed-local' | 'error'>): void
  readonly ended: Promise<NodeStreamEnd>
}

export type NodeStreamSessionHandler = (session: NodeStreamSession) => void | Promise<void>

export interface NodeStreamOfferOptions {
  readonly purpose: string
  /** For the log line; a kind, not a name. */
  readonly label: string
  readonly handler: NodeStreamSessionHandler
  readonly ttlMs?: number
}

export type NodeStreamOfferResult =
  | { readonly kind: 'offer'; readonly offer: NodeStreamOffer }
  | {
      readonly kind: 'refused'
      readonly code: NodeStreamRefusalCode
      readonly detail: string
    }

export type NodeStreamOpenResult =
  | { readonly kind: 'session'; readonly session: NodeStreamSession }
  | {
      readonly kind: 'refused'
      readonly code: NodeStreamRefusalCode
      readonly detail: string
    }

/** `ctx.nodeStreams`. Absent when the addon is loaded in isolation. */
export interface AddonNodeStreams {
  offer(options: NodeStreamOfferOptions): NodeStreamOfferResult
  open(offer: NodeStreamOffer): Promise<NodeStreamOpenResult>
}
