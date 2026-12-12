/**
 * The hub-main provider of the `node-streams` cap (planning#1168): turns an
 * OFFER an addon on another node published into two one-use tickets, tells the
 * offering node to dial, and hands the opener its own ticket.
 *
 * Who is calling comes from the transport stamp: `callerAddonId` (refused
 * `caller-required` when absent) and `callerNodeId` (stamped by `$hub-cap-fwd`
 * for a call from an agent; a call that never crossed a node is the hub's own).
 * Neither is in the input schema, so no session can state them.
 *
 * The OFFER is the caller's claim about a peer; the hub does not vouch for it.
 * The offering node checks `offerId` and `addonId` against what it really
 * published (`offer-unknown`), so a forged offer opens nothing.
 */
import type {
  INodeStreamsProvider,
  IScopedLogger,
  NodeStreamDialInstruction,
  NodeStreamOpenInput,
  NodeStreamOpenReply,
  NodeStreamRefusalCode,
  NodeStreamTicket,
} from '@dominevo/types'
import type { MintedTicket, NodeStreamBroker, NodeStreamDialOutcome } from '@dominevo/server/system'

export interface NodeStreamsProviderDeps {
  readonly broker: Pick<NodeStreamBroker, 'mint' | 'cancel'>
  readonly logger: IScopedLogger
  readonly hubNodeId: string
  /** Is this node connected to the hub right now. Asked BEFORE any dispatch. */
  readonly isNodeOnline: (nodeId: string) => boolean
  /** SHA-256 fingerprint(s) of the leaf the HTTPS listener serves; empty when it serves none. */
  readonly hubCertPins: () => readonly string[]
  /** The full `wss://…/_kernel/node-stream` URL `nodeId` should dial, or `null` when none is known. */
  readonly hubDialUrl: (nodeId: string) => Promise<string | null>
  readonly dispatchDial: (
    nodeId: string,
    instruction: NodeStreamDialInstruction,
  ) => Promise<NodeStreamDialOutcome>
  readonly now?: () => number
}

function stampOf(input: unknown, key: string): string | undefined {
  if (input === null || typeof input !== 'object') return undefined
  const value: unknown = Reflect.get(input, key)
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function ticketFor(
  minted: MintedTicket,
  url: string,
  sessionId: string,
  pins: readonly string[],
): NodeStreamTicket {
  return {
    url,
    token: minted.token,
    hubCertSha256: [...pins],
    sessionId,
    expiresAtMs: minted.expiresAtMs,
  }
}

export function createNodeStreamsProvider(deps: NodeStreamsProviderDeps): INodeStreamsProvider {
  const now = deps.now ?? Date.now
  return {
    async open(input: NodeStreamOpenInput): Promise<NodeStreamOpenReply> {
      const { offer } = input
      const callerAddonId = stampOf(input, 'callerAddonId')
      const openerNodeId = stampOf(input, 'callerNodeId') ?? deps.hubNodeId
      const offererNodeId = offer.nodeId
      const refuse = (code: NodeStreamRefusalCode, detail: string): NodeStreamOpenReply => {
        const full = `${detail} (opener node ${openerNodeId}, offering node ${offererNodeId})`
        deps.logger.warn('node stream open refused', {
          tags: { nodeId: openerNodeId },
          meta: { code, offererNodeId, purpose: offer.purpose, callerAddonId },
        })
        return { status: 'refused', code, detail: full }
      }

      if (callerAddonId === undefined) {
        return refuse('caller-required', 'the call carried no addon identity')
      }
      if (offer.expiresAtMs <= now()) return refuse('offer-expired', 'the offer has expired')
      if (openerNodeId === offererNodeId) {
        return refuse('same-node', 'both ends are one node, use a local channel')
      }
      if (!deps.isNodeOnline(offererNodeId)) {
        return refuse('node-offline', `node ${offererNodeId} is not connected to the hub`)
      }
      const pins = deps.hubCertPins()
      if (pins.length === 0) {
        return refuse('dial-failed', 'the hub serves no TLS certificate to pin')
      }
      const [openerUrl, offererUrl] = await Promise.all([
        deps.hubDialUrl(openerNodeId),
        deps.hubDialUrl(offererNodeId),
      ])
      if (openerUrl === null || offererUrl === null) {
        return refuse('dial-failed', 'the hub has no address these nodes can dial')
      }

      const minted = deps.broker.mint({
        purpose: offer.purpose,
        addonId: offer.addonId,
        openerNodeId,
        offererNodeId,
      })
      if (minted.kind === 'refused') return refuse(minted.code, minted.detail)

      const outcome = await deps.dispatchDial(offererNodeId, {
        offerId: offer.offerId,
        addonId: offer.addonId,
        sessionId: minted.sessionId,
        ticket: ticketFor(minted.offerer, offererUrl, minted.sessionId, pins),
      })
      if (outcome.status === 'refused') {
        deps.broker.cancel(minted.sessionId, 'error')
        return refuse(outcome.code, outcome.detail)
      }
      deps.logger.info('node stream opened', {
        tags: { nodeId: openerNodeId },
        meta: { sessionId: minted.sessionId, offererNodeId, purpose: offer.purpose, callerAddonId },
      })
      return {
        status: 'ok',
        ticket: ticketFor(minted.opener, openerUrl, minted.sessionId, pins),
      }
    },
  }
}
