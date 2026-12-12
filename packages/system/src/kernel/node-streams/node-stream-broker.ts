/**
 * The hub-main rendezvous for node streams (planning#1168).
 *
 * `mint` issues two one-use tickets (opener, offerer) bound to
 * `(sessionId, nodeId, role)`, stored only as SHA-256. `redeem` is the single
 * door a dialling end passes: the ticket is looked up, role-checked, expiry-
 * checked, the proof of possession is checked (skew here, signature through the
 * injected `verifyProof`) and ONLY THEN consumed — a failed proof never burns
 * the ticket, it is logged. `arrive` hands the connected socket over; when both
 * ends are there the sockets are spliced.
 *
 * Pure but for the sockets: the clock and the token source are injected.
 */
import { createHash, randomBytes } from 'node:crypto'
import type {
  IScopedLogger,
  NodeStreamDialProof,
  NodeStreamEnd,
  NodeStreamEndReason,
  NodeStreamRedeemRequest,
  NodeStreamRefusalCode,
  NodeStreamRole,
} from '@dominevo/types'
import {
  NODE_STREAM_MAX_SESSIONS,
  NODE_STREAM_MAX_SESSIONS_PER_NODE,
  NODE_STREAM_PROOF_MAX_SKEW_MS,
  NODE_STREAM_TICKET_TTL_MS,
} from '@dominevo/types/addon'
import type { WebSocket } from 'ws'
import {
  DEFAULT_SPLICE_TIMINGS,
  closeNodeStreamSocket,
  type NodeStreamSplice,
  type NodeStreamSpliceTimings,
  spliceNodeStreams,
} from './node-stream-splice.js'

export interface ProofVerificationInput {
  /** The node the ticket was minted for: its recorded mesh leaf signs. */
  readonly nodeId: string
  readonly sessionId: string
  readonly role: NodeStreamRole
  readonly proof: NodeStreamDialProof
}

export type ProofVerdict = { readonly ok: true } | { readonly ok: false; readonly reason: string }

/** Checks the signature against the node's recorded, non-revoked mesh leaf. */
export type VerifyProof = (input: ProofVerificationInput) => ProofVerdict | Promise<ProofVerdict>

export interface NodeStreamBrokerLimits {
  readonly ticketTtlMs: number
  readonly maxSessions: number
  readonly maxSessionsPerNode: number
  readonly proofMaxSkewMs: number
}

export const DEFAULT_BROKER_LIMITS: NodeStreamBrokerLimits = {
  ticketTtlMs: NODE_STREAM_TICKET_TTL_MS,
  maxSessions: NODE_STREAM_MAX_SESSIONS,
  maxSessionsPerNode: NODE_STREAM_MAX_SESSIONS_PER_NODE,
  proofMaxSkewMs: NODE_STREAM_PROOF_MAX_SKEW_MS,
}

export interface NodeStreamBrokerOptions {
  readonly logger: IScopedLogger
  readonly verifyProof: VerifyProof
  readonly now?: () => number
  readonly limits?: NodeStreamBrokerLimits
  readonly spliceTimings?: NodeStreamSpliceTimings
  /** 32 random bytes as base64url; replaced by tests. */
  readonly newToken?: () => string
  readonly newSessionId?: () => string
  /** Called once per spliced session when it ends (metrics, tests). */
  readonly onSessionEnded?: (sessionId: string, end: NodeStreamEnd) => void
}

export interface MintRequest {
  readonly purpose: string
  readonly addonId: string
  readonly openerNodeId: string
  readonly offererNodeId: string
}

export interface MintedTicket {
  readonly token: string
  readonly expiresAtMs: number
}

export type MintResult =
  | {
      readonly kind: 'minted'
      readonly sessionId: string
      readonly opener: MintedTicket
      readonly offerer: MintedTicket
    }
  | { readonly kind: 'refused'; readonly code: NodeStreamRefusalCode; readonly detail: string }

export type RedeemResult =
  | {
      readonly kind: 'redeemed'
      readonly sessionId: string
      readonly role: NodeStreamRole
      readonly nodeId: string
    }
  | {
      readonly kind: 'refused'
      readonly code: NodeStreamRefusalCode
      /** The HTTP status the route answers with. */
      readonly status: number
    }

interface TicketState {
  readonly sessionId: string
  readonly role: NodeStreamRole
  readonly nodeId: string
  readonly expiresAtMs: number
  used: boolean
}

interface SessionState {
  readonly sessionId: string
  readonly request: MintRequest
  readonly sockets: Partial<Record<NodeStreamRole, WebSocket>>
  readonly expiryTimer: NodeJS.Timeout
  splice: NodeStreamSplice | null
}

export interface NodeStreamBroker {
  mint(request: MintRequest): MintResult
  redeem(request: NodeStreamRedeemRequest): Promise<RedeemResult>
  /** The redeemed end's connected socket. Paused until the peer arrives. */
  arrive(sessionId: string, role: NodeStreamRole, socket: WebSocket): void
  /**
   * Forget a session the hub minted but whose dial was refused or failed:
   * frees its slot and kills both tickets. A session already spliced is left to
   * its own end.
   */
  cancel(sessionId: string, reason: NodeStreamEndReason): void
  /** Ends every session of a node (`$node.disconnected`). */
  endSessionsOfNode(nodeId: string, reason: NodeStreamEndReason): void
  /** Ends everything; for shutdown. */
  shutdown(): void
  readonly sessionCount: number
}

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')
const defaultToken = (): string => randomBytes(32).toString('base64url')
const defaultSessionId = (): string => randomBytes(12).toString('hex')

export function createNodeStreamBroker(options: NodeStreamBrokerOptions): NodeStreamBroker {
  const now = options.now ?? Date.now
  const limits = options.limits ?? DEFAULT_BROKER_LIMITS
  const newToken = options.newToken ?? defaultToken
  const newSessionId = options.newSessionId ?? defaultSessionId
  const logger = options.logger
  const tickets = new Map<string, TicketState>()
  const sessions = new Map<string, SessionState>()

  const dropSession = (sessionId: string): void => {
    const session = sessions.get(sessionId)
    if (!session) return
    clearTimeout(session.expiryTimer)
    sessions.delete(sessionId)
    for (const [hash, t] of tickets) if (t.sessionId === sessionId) tickets.delete(hash)
  }

  const sessionsTouching = (nodeId: string): number => {
    let n = 0
    for (const s of sessions.values()) {
      if (s.request.openerNodeId === nodeId || s.request.offererNodeId === nodeId) n++
    }
    return n
  }

  const refuseMint = (
    code: NodeStreamRefusalCode,
    detail: string,
    request: MintRequest,
  ): MintResult => {
    logger.warn('node stream refused', {
      tags: { nodeId: request.openerNodeId },
      meta: { code, detail, purpose: request.purpose, addonId: request.addonId },
    })
    return { kind: 'refused', code, detail }
  }

  const refuseRedeem = (
    code: NodeStreamRefusalCode,
    status: number,
    ticket: TicketState | undefined,
    extra?: Record<string, unknown>,
  ): RedeemResult => {
    logger.warn('node stream ticket refused', {
      tags: ticket ? { nodeId: ticket.nodeId } : undefined,
      meta: { code, status, sessionId: ticket?.sessionId, role: ticket?.role, ...extra },
    })
    return { kind: 'refused', code, status }
  }

  const mint = (request: MintRequest): MintResult => {
    if (request.openerNodeId === request.offererNodeId) {
      return refuseMint('same-node', 'both ends are on one node', request)
    }
    if (sessions.size >= limits.maxSessions) {
      return refuseMint('sessions-exhausted', `${limits.maxSessions} sessions are open`, request)
    }
    for (const nodeId of [request.openerNodeId, request.offererNodeId]) {
      if (sessionsTouching(nodeId) >= limits.maxSessionsPerNode) {
        return refuseMint(
          'node-sessions-exhausted',
          `node ${nodeId} is at its session bound`,
          request,
        )
      }
    }
    const sessionId = newSessionId()
    const expiresAtMs = now() + limits.ticketTtlMs
    const opener: MintedTicket = { token: newToken(), expiresAtMs }
    const offerer: MintedTicket = { token: newToken(), expiresAtMs }
    tickets.set(hashToken(opener.token), {
      sessionId,
      role: 'opener',
      nodeId: request.openerNodeId,
      expiresAtMs,
      used: false,
    })
    tickets.set(hashToken(offerer.token), {
      sessionId,
      role: 'offerer',
      nodeId: request.offererNodeId,
      expiresAtMs,
      used: false,
    })
    const expiryTimer = setTimeout(() => {
      const session = sessions.get(sessionId)
      if (!session || session.splice) return
      logger.warn('node stream peer never dialled', {
        tags: { nodeId: request.openerNodeId },
        meta: { sessionId, purpose: request.purpose, arrived: Object.keys(session.sockets) },
      })
      for (const socket of Object.values(session.sockets))
        closeNodeStreamSocket(socket, 1008, 'peer-never-dialled')
      dropSession(sessionId)
    }, limits.ticketTtlMs)
    expiryTimer.unref()
    sessions.set(sessionId, { sessionId, request, sockets: {}, expiryTimer, splice: null })
    logger.info('node stream minted', {
      tags: { nodeId: request.openerNodeId },
      meta: {
        sessionId,
        purpose: request.purpose,
        addonId: request.addonId,
        openerNodeId: request.openerNodeId,
        offererNodeId: request.offererNodeId,
      },
    })
    return { kind: 'minted', sessionId, opener, offerer }
  }

  const redeem = async (request: NodeStreamRedeemRequest): Promise<RedeemResult> => {
    const ticket = tickets.get(hashToken(request.token))
    if (!ticket) return refuseRedeem('ticket-unknown', 404, undefined)
    if (ticket.role !== request.role) return refuseRedeem('wrong-role', 403, ticket)
    if (ticket.used) return refuseRedeem('ticket-used', 410, ticket)
    if (now() >= ticket.expiresAtMs) return refuseRedeem('ticket-expired', 410, ticket)
    const { proof } = request
    if (proof.sessionId !== ticket.sessionId || proof.role !== ticket.role) {
      return refuseRedeem('proof-invalid', 401, ticket, { why: 'proof names another session' })
    }
    if (Math.abs(now() - proof.timestampMs) > limits.proofMaxSkewMs) {
      return refuseRedeem('proof-expired', 401, ticket)
    }
    const verdict = await options.verifyProof({
      nodeId: ticket.nodeId,
      sessionId: ticket.sessionId,
      role: ticket.role,
      proof,
    })
    if (!verdict.ok) return refuseRedeem('proof-invalid', 401, ticket, { why: verdict.reason })
    // The ticket may have been redeemed or have expired while the proof was
    // being verified: re-check, then consume.
    if (ticket.used) return refuseRedeem('ticket-used', 410, ticket)
    if (now() >= ticket.expiresAtMs) return refuseRedeem('ticket-expired', 410, ticket)
    ticket.used = true
    logger.info('node stream dialled', {
      tags: { nodeId: ticket.nodeId },
      meta: { sessionId: ticket.sessionId, role: ticket.role },
    })
    return {
      kind: 'redeemed',
      sessionId: ticket.sessionId,
      role: ticket.role,
      nodeId: ticket.nodeId,
    }
  }

  const arrive = (sessionId: string, role: NodeStreamRole, socket: WebSocket): void => {
    const session = sessions.get(sessionId)
    if (!session) {
      closeNodeStreamSocket(socket, 1008, 'peer-never-dialled')
      return
    }
    // The first end waits PAUSED: no byte is read until the peer is here.
    socket.pause()
    session.sockets[role] = socket
    const { opener, offerer } = session.sockets
    if (!opener || !offerer) {
      // A socket error on the waiting end (a reset, an oversized frame) must not surface as an
      // uncaught exception in hub-main: the session is gone, and says why.
      socket.on('error', (err: Error) => {
        if (session.splice) return
        logger.warn('node stream waiting end failed', {
          tags: {
            nodeId:
              role === 'opener' ? session.request.openerNodeId : session.request.offererNodeId,
          },
          meta: { sessionId, role, err: err.message },
        })
        closeNodeStreamSocket(socket, 1011, 'error')
        dropSession(sessionId)
      })
      socket.on('close', () => {
        if (!session.splice) dropSession(sessionId)
      })
      return
    }
    clearTimeout(session.expiryTimer)
    const splice = spliceNodeStreams(opener, offerer, {
      sessionId,
      purpose: session.request.purpose,
      addonId: session.request.addonId,
      openerNodeId: session.request.openerNodeId,
      offererNodeId: session.request.offererNodeId,
      logger,
      timings: options.spliceTimings ?? DEFAULT_SPLICE_TIMINGS,
      now,
    })
    session.splice = splice
    void splice.ended.then((end: NodeStreamEnd) => {
      logger.debug('node stream released', {
        tags: { nodeId: session.request.openerNodeId },
        meta: { sessionId, reason: end.reason },
      })
      options.onSessionEnded?.(sessionId, end)
      dropSession(sessionId)
    })
  }

  const endSessionsOfNode = (nodeId: string, reason: NodeStreamEndReason): void => {
    for (const session of [...sessions.values()]) {
      const { openerNodeId, offererNodeId } = session.request
      if (openerNodeId !== nodeId && offererNodeId !== nodeId) continue
      if (session.splice) session.splice.end(reason)
      else {
        for (const socket of Object.values(session.sockets))
          closeNodeStreamSocket(socket, 1011, reason)
        dropSession(session.sessionId)
      }
    }
  }

  const cancel = (sessionId: string, reason: NodeStreamEndReason): void => {
    const session = sessions.get(sessionId)
    if (!session || session.splice) return
    for (const socket of Object.values(session.sockets)) closeNodeStreamSocket(socket, 1011, reason)
    dropSession(sessionId)
  }

  const shutdown = (): void => {
    for (const session of [...sessions.values()]) {
      if (session.splice) session.splice.end('shutdown')
      else {
        for (const socket of Object.values(session.sockets))
          closeNodeStreamSocket(socket, 1000, 'shutdown')
        dropSession(session.sessionId)
      }
    }
  }

  return {
    mint,
    redeem,
    arrive,
    cancel,
    endSessionsOfNode,
    shutdown,
    get sessionCount() {
      return sessions.size
    },
  }
}
