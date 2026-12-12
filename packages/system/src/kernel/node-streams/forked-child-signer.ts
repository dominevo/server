/**
 * Signing a node-stream dial proof FOR a forked addon (planning#1168).
 *
 * A forked addon runner has no mesh key: the key belongs to the node's main
 * process (hub-main, agent-main), which holds it in {@link NodeStreamProver}
 * and never hands it out. The child does its own pinned dial (so the session
 * bytes never touch the parent) and asks the parent, over its UDS, for ONE thing:
 * the signature of a proof. This module is the parent's answer.
 *
 * It is not a signing oracle. The request has four typed fields and nothing else
 * (`.strict()`), each field is checked against its own shape, and the bytes that
 * are signed are built here by `signNodeStreamProof` from those fields, behind the
 * domain prefix, never taken from the child. A `sessionId` cannot carry the `\n`
 * the payload is joined with, so no field can forge another. On top of that:
 *
 * - an OFFERER proof is signed only for a session whose dial instruction this
 *   parent itself delivered to that very child (`noteDelivered`), once;
 * - an OPENER proof cannot be tied to a delivery: the opener's ticket reaches the
 *   child as the reply of a generic cap call the parent does not read. It is
 *   bound instead by the same field checks, a freshness window, a per-child
 *   rate limit, and a log line per signature. A proof is useless without the
 *   bearer ticket, which the hub mints only for the calling node.
 */
import {
  type IScopedLogger,
  type NodeStreamRefusalCode,
  type NodeStreamRole,
  NodeStreamRefusalCodeSchema,
  NodeStreamRoleSchema,
} from '@dominevo/types'
import { NODE_STREAM_PROOF_MAX_SKEW_MS, NODE_STREAM_TICKET_TTL_MS } from '@dominevo/types/addon'
import { z } from 'zod'
import type { NodeStreamProver } from './mesh-dial-identity.js'

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/
/** A SHA-256 fingerprint, with or without the colons, in either case. */
const FINGERPRINT = /^[0-9A-Fa-f]{2}(:?[0-9A-Fa-f]{2}){31}$/

/** The four fields a proof is made of, and nothing else: no field carries free-form bytes. */
const signRequestShape = z
  .object({
    kind: z.literal('node-stream-sign'),
    sessionId: z.string().regex(SESSION_ID),
    role: NodeStreamRoleSchema,
    hubCertSha256: z.string().regex(FINGERPRINT),
    timestampMs: z.number().int().nonnegative(),
  })
  .strict()
export interface NodeStreamSignRequest {
  readonly kind: 'node-stream-sign'
  readonly sessionId: string
  readonly role: NodeStreamRole
  readonly hubCertSha256: string
  readonly timestampMs: number
}
export const NodeStreamSignRequestSchema: z.ZodType<NodeStreamSignRequest> = signRequestShape

const signReplyShape = z.object({
  signature: z.string().min(1),
  leafPem: z.string().min(1),
})
export interface NodeStreamSignReply {
  readonly signature: string
  readonly leafPem: string
}
export const NodeStreamSignReplySchema: z.ZodType<NodeStreamSignReply> = signReplyShape

/** A parent's refusal as it crosses the link: a typed code, so the child can name the reason. */
export interface NodeStreamSignRefusal {
  readonly refused: { readonly code: NodeStreamRefusalCode; readonly detail: string }
}
export type NodeStreamSignAnswer = NodeStreamSignReply | NodeStreamSignRefusal

const signAnswerShape = z.union([
  signReplyShape,
  z.object({ refused: z.object({ code: NodeStreamRefusalCodeSchema, detail: z.string() }) }),
])
export const NodeStreamSignAnswerSchema: z.ZodType<NodeStreamSignAnswer> = signAnswerShape

export class NodeStreamSignRefusedError extends Error {
  constructor(
    readonly code: NodeStreamRefusalCode,
    detail: string,
  ) {
    super(detail)
    this.name = 'NodeStreamSignRefusedError'
  }
}

export interface ForkedChildSigner {
  /** The parent delivered the dial instruction of `sessionId` to `childId`. */
  noteDelivered(childId: string, sessionId: string): void
  /** Sign for `childId`, or throw {@link NodeStreamSignRefusedError}. `raw` is what came off the wire. */
  sign(childId: string, raw: unknown): Promise<NodeStreamSignReply>
}

export interface ForkedChildSignerOptions {
  readonly getProver: () => NodeStreamProver | null
  readonly logger: IScopedLogger
  /** This node (the HOST id), for the `nodeId` tag. */
  readonly nodeId: string
  readonly now?: () => number
  readonly maxSignsPerWindow?: number
  readonly windowMs?: number
  readonly maxDeliveries?: number
}

const DEFAULT_MAX_SIGNS_PER_WINDOW = 16
const DEFAULT_WINDOW_MS = 10_000
const DEFAULT_MAX_DELIVERIES = 256
/** A delivered instruction is good for the ticket's life plus the proof skew. */
const DELIVERY_TTL_MS = NODE_STREAM_TICKET_TTL_MS + NODE_STREAM_PROOF_MAX_SKEW_MS

interface Delivery {
  readonly childId: string
  readonly atMs: number
}

export function createForkedChildSigner(options: ForkedChildSignerOptions): ForkedChildSigner {
  const now = options.now ?? Date.now
  const maxSigns = options.maxSignsPerWindow ?? DEFAULT_MAX_SIGNS_PER_WINDOW
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS
  const maxDeliveries = options.maxDeliveries ?? DEFAULT_MAX_DELIVERIES
  const tags = { nodeId: options.nodeId }
  /** Insertion order is age order; the oldest goes first when the bound is hit. */
  const deliveries = new Map<string, Delivery>()
  const recentSigns = new Map<string, number[]>()

  const refuse = (
    childId: string,
    code: NodeStreamRefusalCode,
    detail: string,
    sessionId?: string,
  ): never => {
    options.logger.warn('node stream proof signing refused for a forked addon', {
      tags,
      meta: { childId, code, detail, sessionId },
    })
    throw new NodeStreamSignRefusedError(code, detail)
  }

  const overRate = (childId: string, at: number): boolean => {
    const recent = (recentSigns.get(childId) ?? []).filter((t) => at - t < windowMs)
    if (recent.length >= maxSigns) {
      recentSigns.set(childId, recent)
      return true
    }
    recent.push(at)
    recentSigns.set(childId, recent)
    return false
  }

  return {
    noteDelivered: (childId, sessionId) => {
      deliveries.delete(sessionId)
      deliveries.set(sessionId, { childId, atMs: now() })
      while (deliveries.size > maxDeliveries) {
        const oldest = deliveries.keys().next()
        if (oldest.done === true) break
        deliveries.delete(oldest.value)
      }
    },
    sign: async (childId, raw) => {
      const prover = options.getProver()
      if (prover === null) {
        return refuse(childId, 'no-mesh-identity', 'this node holds no mesh identity to sign with')
      }
      const parsed = signRequestShape.safeParse(raw)
      if (!parsed.success) {
        return refuse(childId, 'proof-invalid', 'the request is not a node-stream proof request')
      }
      const request = parsed.data
      const at = now()
      if (Math.abs(at - request.timestampMs) > NODE_STREAM_PROOF_MAX_SKEW_MS) {
        return refuse(
          childId,
          'proof-expired',
          'the timestamp is outside the freshness window',
          request.sessionId,
        )
      }
      const delivery = deliveries.get(request.sessionId)
      if (delivery !== undefined && at - delivery.atMs > DELIVERY_TTL_MS) {
        deliveries.delete(request.sessionId)
      }
      const known = deliveries.get(request.sessionId)
      if (known !== undefined && known.childId !== childId) {
        return refuse(
          childId,
          'wrong-role',
          'the session was delivered to another addon runner',
          request.sessionId,
        )
      }
      if (request.role === 'offerer' && known === undefined) {
        return refuse(
          childId,
          'ticket-unknown',
          'no dial instruction for this session was delivered to this runner',
          request.sessionId,
        )
      }
      if (overRate(childId, at)) {
        return refuse(
          childId,
          'proof-invalid',
          'too many proof requests from this runner',
          request.sessionId,
        )
      }
      if (request.role === 'offerer') deliveries.delete(request.sessionId)
      const proof = await prover({
        sessionId: request.sessionId,
        role: request.role,
        hubCertSha256: request.hubCertSha256,
        timestampMs: request.timestampMs,
      })
      options.logger.info('node stream proof signed for a forked addon', {
        tags,
        meta: { childId, sessionId: request.sessionId, role: request.role },
      })
      return { signature: proof.signature, leafPem: proof.leafPem }
    },
  }
}

const SLOT = Symbol.for('dominevo.node-streams.forked-child-signer')

/** The process's signer (installed by hub-main / agent-main at boot); `null` clears it. */
export function setProcessForkedChildSigner(signer: ForkedChildSigner | null): void {
  if (signer === null) Reflect.deleteProperty(globalThis, SLOT)
  else Reflect.set(globalThis, SLOT, signer)
}

function isSigner(value: unknown): value is ForkedChildSigner {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof Reflect.get(value, 'sign') === 'function' &&
    typeof Reflect.get(value, 'noteDelivered') === 'function'
  )
}

export function getProcessForkedChildSigner(): ForkedChildSigner | null {
  const value: unknown = Reflect.get(globalThis, SLOT)
  return isSigner(value) ? value : null
}

/**
 * What a parent's `LocalChildRegistry` calls: the process signer's answer. A refusal is an ANSWER
 * with its code (never a thrown string), so the child can tell a rate limit from a missing key.
 */
export async function signForForkedChild(
  childId: string,
  request: unknown,
): Promise<NodeStreamSignAnswer> {
  return answerForkedChildSign(getProcessForkedChildSigner(), childId, request)
}

/** The same answer for an explicit signer (`null`: this node installed none). */
export async function answerForkedChildSign(
  signer: ForkedChildSigner | null,
  childId: string,
  request: unknown,
): Promise<NodeStreamSignAnswer> {
  try {
    if (signer === null) {
      throw new NodeStreamSignRefusedError('no-mesh-identity', 'this node installed no signer')
    }
    return await signer.sign(childId, request)
  } catch (cause) {
    if (cause instanceof NodeStreamSignRefusedError) {
      return { refused: { code: cause.code, detail: cause.message } }
    }
    throw cause
  }
}

/** The parent just delivered `sessionId`'s dial instruction to `childId`. No-op without a signer. */
export function noteNodeStreamDelivered(childId: string, sessionId: string): void {
  getProcessForkedChildSigner()?.noteDelivered(childId, sessionId)
}
