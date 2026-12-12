/**
 * Two ends of a node stream in one process: `node.offer(...)` is the offering node's
 * `ctx.nodeStreams`, `hub.open(offer)` the opening hub's. A taken offer is a real in-memory Duplex
 * pair, so half-close, backpressure and an ended session behave as the spliced stream does.
 */
import { duplexPair } from 'node:stream'
import type {
  AddonNodeStreams,
  NodeStreamEnd,
  NodeStreamEndReason,
  NodeStreamOffer,
  NodeStreamOfferOptions,
  NodeStreamSession,
} from '@dominevo/types'

export interface NodeStreamsPair {
  readonly node: AddonNodeStreams
  readonly hub: AddonNodeStreams
  /** Offers made and not yet taken. */
  pending(): number
  /** Offers opened. */
  opened(): number
  /** Sessions that ended, by the reason each side saw first. */
  readonly endings: NodeStreamEndReason[]
}

export function nodeStreamsPair(nodeId = 'node-02'): NodeStreamsPair {
  const waiting = new Map<string, NodeStreamOfferOptions>()
  const endings: NodeStreamEndReason[] = []
  let serial = 0
  let openedCount = 0
  const node: AddonNodeStreams = {
    offer: (options) => {
      const offer: NodeStreamOffer = {
        offerId: `offer-${++serial}`,
        nodeId,
        addonId: '@dominevo/addon-net-tools',
        purpose: options.purpose,
        expiresAtMs: Date.now() + 30_000,
      }
      waiting.set(offer.offerId, options)
      return { kind: 'offer', offer }
    },
    open: async () => ({
      kind: 'refused',
      code: 'dial-failed',
      detail: 'the node side only offers',
    }),
  }
  const hub: AddonNodeStreams = {
    offer: () => ({ kind: 'refused', code: 'dial-failed', detail: 'the hub side only opens' }),
    open: async (offer) => {
      const options = waiting.get(offer.offerId)
      if (options === undefined)
        return { kind: 'refused', code: 'ticket-unknown', detail: 'no such offer' }
      waiting.delete(offer.offerId)
      openedCount += 1
      const [hubEnd, nodeEnd] = duplexPair()
      const startedAt = Date.now()
      let settle: (end: NodeStreamEnd) => void = () => undefined
      const both = new Promise<NodeStreamEnd>((resolve) => {
        settle = resolve
      })
      let over = false
      const finish = (reason: NodeStreamEndReason): void => {
        if (over) return
        over = true
        endings.push(reason)
        settle({
          reason,
          bytesIn: 0,
          bytesOut: 0,
          durationMs: Date.now() - startedAt,
        })
        hubEnd.destroy()
        nodeEnd.destroy()
      }
      let closed = 0
      const oneClosed = (): void => {
        closed += 1
        if (closed === 2) finish('closed-remote')
      }
      hubEnd.once('close', oneClosed)
      nodeEnd.once('close', oneClosed)
      const session = (hubSide: boolean): NodeStreamSession => ({
        sessionId: `session-${serial}`,
        stream: hubSide ? hubEnd : nodeEnd,
        end: (why) => finish(why ?? 'closed-local'),
        ended: both,
      })
      void options.handler(session(false))
      return { kind: 'session', session: session(true) }
    },
  }
  return {
    node,
    hub,
    pending: () => waiting.size,
    opened: () => openedCount,
    endings,
  }
}
