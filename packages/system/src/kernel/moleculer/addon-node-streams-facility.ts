/**
 * `ctx.nodeStreams` for one addon process (planning#1168).
 *
 * Offer, open, accept a dial, dispose. The facility is kernel code in the
 * ADDON's process, as `peerBytes` is: it performs the dial itself (pinned to the
 * hub certificate, proof signed with the mesh key), so session bytes never touch
 * agent-main. Moleculer only carried the one-shot ticket.
 *
 * - `offer` registers a handler, bounded per process, swept on mint, one-use.
 * - `open` asks the hub for tickets (`requestTicket`), dials as the opener and
 *   returns the session only after the hub reported `spliced`.
 * - `acceptDial` is what a `$node-streams.dial` instruction reaches: it checks the
 *   offer, answers `dialling`, and dials as the offerer in the background; the
 *   offer's handler gets the session after `spliced`.
 * - `dispose` ends every live session `shutdown` and forgets every offer.
 *
 * Every exit is one log line, tagged with the node; a bearer is never logged.
 */
import { randomBytes } from 'node:crypto'
import type {
  AddonNodeStreams,
  IScopedLogger,
  NodeStreamDialInstruction,
  NodeStreamOffer,
  NodeStreamOfferOptions,
  NodeStreamOfferResult,
  NodeStreamOpenReply,
  NodeStreamOpenResult,
  NodeStreamRefusalCode,
  NodeStreamRole,
  NodeStreamSession,
  NodeStreamSessionHandler,
  NodeStreamTicket,
} from '@dominevo/types'
import {
  NODE_STREAM_MAX_OUTSTANDING_OFFERS,
  NODE_STREAM_OFFER_TTL_MS,
  NODE_STREAM_STALL_MS,
} from '@dominevo/types/addon'
import {
  getProcessNodeStreamProver,
  type NodeStreamProver,
} from '../node-streams/mesh-dial-identity.js'
import { registerNodeStreamAcceptor } from '../node-streams/node-stream-dial-router.js'
import {
  createNodeStreamEndpoint,
  type NodeStreamEndpoint,
} from '../node-streams/node-stream-session.js'
import type { NodeStreamDialOutcome } from '../node-streams/node-streams-service.js'
import { dialPinnedHub } from '../node-streams/pinned-hub-dial.js'
import { hostNodeIdOf } from './addon-peer-bytes-facility.js'

export interface AddonNodeStreamsFacility {
  readonly nodeStreams: AddonNodeStreams
  /** What a `$node-streams.dial` instruction for this addon reaches. */
  acceptDial(instruction: NodeStreamDialInstruction): Promise<NodeStreamDialOutcome>
  dispose(): Promise<void>
}

export interface AddonNodeStreamsFacilityArgs {
  readonly addonId: string
  readonly logger: IScopedLogger
  /** This process's node id (`<host>` or `<host>/<runner>`); offers name the HOST. */
  readonly nodeId: string
  /** Ask hub-main for the opener's ticket (and have the offering node told to dial). */
  readonly requestTicket: (offer: NodeStreamOffer) => Promise<NodeStreamOpenReply>
  /** Signs the dial proof; absent in a process that holds no mesh identity. */
  readonly getProver?: () => NodeStreamProver | null
  readonly now?: () => number
  readonly offerTtlMs?: number
  readonly maxOutstandingOffers?: number
  readonly stallMs?: number
  readonly dialTimeoutMs?: number
}

interface PendingOffer {
  readonly handler: NodeStreamSessionHandler
  readonly label: string
  readonly purpose: string
  readonly expiresAtMs: number
  used: boolean
}

type EndpointResult =
  | { readonly kind: 'endpoint'; readonly endpoint: NodeStreamEndpoint }
  | { readonly kind: 'refused'; readonly code: NodeStreamRefusalCode; readonly detail: string }

const NO_IDENTITY_DETAIL =
  'this process holds no mesh identity, so it cannot prove itself to the hub'

export function createAddonNodeStreamsFacility(
  args: AddonNodeStreamsFacilityArgs,
): AddonNodeStreamsFacility {
  const now = args.now ?? Date.now
  const offerTtlMs = args.offerTtlMs ?? NODE_STREAM_OFFER_TTL_MS
  const maxOffers = args.maxOutstandingOffers ?? NODE_STREAM_MAX_OUTSTANDING_OFFERS
  const getProver = args.getProver ?? getProcessNodeStreamProver
  const hostNodeId = hostNodeIdOf(args.nodeId)
  const tags = { nodeId: hostNodeId }
  const offers = new Map<string, PendingOffer>()
  const live = new Set<NodeStreamEndpoint>()
  let disposed = false

  const sweep = (): void => {
    const at = now()
    for (const [offerId, entry] of offers) {
      if (entry.expiresAtMs <= at) offers.delete(offerId)
    }
  }

  const connect = async (
    ticket: NodeStreamTicket,
    role: NodeStreamRole,
    prove: NodeStreamProver,
  ): Promise<EndpointResult> => {
    const dial = await dialPinnedHub({
      ticket,
      role,
      prove,
      logger: args.logger,
      nodeId: hostNodeId,
      now,
      ...(args.dialTimeoutMs !== undefined ? { timeoutMs: args.dialTimeoutMs } : {}),
    })
    if (dial.kind === 'refused') return dial
    if (disposed) {
      dial.ws.terminate()
      return { kind: 'refused', code: 'dial-failed', detail: 'the facility was disposed' }
    }
    const endpoint = createNodeStreamEndpoint(dial.ws, {
      sessionId: ticket.sessionId,
      logger: args.logger,
      nodeId: hostNodeId,
      now,
      stallMs: args.stallMs ?? NODE_STREAM_STALL_MS,
    })
    live.add(endpoint)
    void endpoint.session.ended.then(() => live.delete(endpoint))
    const outcome = await endpoint.spliced
    if (outcome.kind === 'ended') {
      const code: NodeStreamRefusalCode =
        outcome.end.reason === 'peer-never-dialled' ? 'peer-never-dialled' : 'dial-failed'
      return {
        kind: 'refused',
        code,
        detail: `the session ended before it was spliced: ${outcome.end.reason}`,
      }
    }
    args.logger.info('node stream spliced', {
      tags,
      meta: { sessionId: ticket.sessionId, role, addonId: args.addonId },
    })
    return { kind: 'endpoint', endpoint }
  }

  const noIdentity = (op: string, purpose: string): NodeStreamOfferResult => {
    args.logger.warn('node stream offer refused: no mesh identity', {
      tags,
      meta: { op, addonId: args.addonId, purpose },
    })
    return { kind: 'refused', code: 'no-mesh-identity', detail: NO_IDENTITY_DETAIL }
  }

  const offer = (options: NodeStreamOfferOptions): NodeStreamOfferResult => {
    if (disposed)
      return { kind: 'refused', code: 'dial-failed', detail: 'the facility was disposed' }
    // A process that cannot prove itself could never dial the offer: refuse before minting one.
    if (getProver() === null) return noIdentity('offer', options.purpose)
    sweep()
    let outstanding = 0
    for (const entry of offers.values()) if (!entry.used) outstanding++
    if (outstanding >= maxOffers) {
      args.logger.warn('node stream offer refused: too many outstanding', {
        tags,
        meta: { addonId: args.addonId, purpose: options.purpose, outstanding },
      })
      return {
        kind: 'refused',
        code: 'offer-exhausted',
        detail: `${maxOffers} offers are outstanding`,
      }
    }
    const offerId = randomBytes(16).toString('hex')
    const expiresAtMs = now() + Math.min(options.ttlMs ?? offerTtlMs, offerTtlMs)
    offers.set(offerId, {
      handler: options.handler,
      label: options.label,
      purpose: options.purpose,
      expiresAtMs,
      used: false,
    })
    args.logger.info('node stream offered', {
      tags,
      meta: { addonId: args.addonId, purpose: options.purpose, label: options.label, offerId },
    })
    return {
      kind: 'offer',
      offer: {
        offerId,
        nodeId: hostNodeId,
        addonId: args.addonId,
        purpose: options.purpose,
        expiresAtMs,
      },
    }
  }

  const open = async (target: NodeStreamOffer): Promise<NodeStreamOpenResult> => {
    const refuse = (code: NodeStreamRefusalCode, detail: string): NodeStreamOpenResult => {
      args.logger.warn('node stream open refused', {
        tags,
        meta: {
          code,
          detail,
          addonId: args.addonId,
          purpose: target.purpose,
          peerNodeId: target.nodeId,
        },
      })
      return { kind: 'refused', code, detail }
    }
    if (disposed) return refuse('dial-failed', 'the facility was disposed')
    // Before any hub round-trip: no ticket is minted for an end that cannot dial.
    const prove = getProver()
    if (prove === null) return refuse('no-mesh-identity', NO_IDENTITY_DETAIL)
    if (target.expiresAtMs <= now()) return refuse('offer-expired', 'the offer has expired')
    let reply: NodeStreamOpenReply
    try {
      reply = await args.requestTicket(target)
    } catch (cause) {
      return refuse(
        'dial-failed',
        `the hub did not answer: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
    if (reply.status === 'refused') return refuse(reply.code, reply.detail)
    const connected = await connect(reply.ticket, 'opener', prove)
    if (connected.kind === 'refused') return refuse(connected.code, connected.detail)
    return { kind: 'session', session: connected.endpoint.session }
  }

  const serveOffer = async (
    entry: PendingOffer,
    instruction: NodeStreamDialInstruction,
    prove: NodeStreamProver,
  ): Promise<void> => {
    const connected = await connect(instruction.ticket, 'offerer', prove)
    if (connected.kind === 'refused') {
      args.logger.warn('node stream offer could not be served', {
        tags,
        meta: {
          sessionId: instruction.sessionId,
          code: connected.code,
          detail: connected.detail,
          purpose: entry.purpose,
        },
      })
      return
    }
    const session: NodeStreamSession = connected.endpoint.session
    try {
      await entry.handler(session)
    } catch (cause) {
      args.logger.error('node stream handler failed', {
        tags,
        meta: {
          sessionId: instruction.sessionId,
          purpose: entry.purpose,
          reason: cause instanceof Error ? cause.message : String(cause),
        },
      })
      session.end('error')
    }
  }

  const acceptDial = async (
    instruction: NodeStreamDialInstruction,
  ): Promise<NodeStreamDialOutcome> => {
    const refuse = (code: NodeStreamRefusalCode, detail: string): NodeStreamDialOutcome => {
      args.logger.warn('node stream dial instruction refused', {
        tags,
        meta: { code, detail, addonId: args.addonId, sessionId: instruction.sessionId },
      })
      return { status: 'refused', code, detail }
    }
    if (disposed) return refuse('offer-unknown', 'the facility was disposed')
    const prove = getProver()
    if (prove === null) return refuse('no-mesh-identity', NO_IDENTITY_DETAIL)
    const entry = offers.get(instruction.offerId)
    if (entry === undefined) return refuse('offer-unknown', 'no such offer')
    if (entry.expiresAtMs <= now()) {
      offers.delete(instruction.offerId)
      return refuse('offer-expired', 'the offer has expired')
    }
    if (entry.used) return refuse('offer-used', 'the offer was already taken')
    entry.used = true
    void serveOffer(entry, instruction, prove)
    return { status: 'dialling' }
  }

  const unregister = registerNodeStreamAcceptor(args.addonId, acceptDial)

  const dispose = async (): Promise<void> => {
    disposed = true
    unregister()
    offers.clear()
    const open = [...live]
    for (const endpoint of open) endpoint.endWith('shutdown')
    await Promise.all(open.map((endpoint) => endpoint.session.ended))
  }

  return { nodeStreams: { offer, open }, acceptDial, dispose }
}
