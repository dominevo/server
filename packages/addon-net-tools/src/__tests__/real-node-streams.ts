/**
 * Node streams as they run: the kernel's own sessions, broker and splice over real sockets. A session that is
 * CUT ends its reader like a whole one here, which the in-memory pair of `node-streams-fixture.ts` never does.
 */
import type {
  AddonNodeStreams,
  NodeStreamOffer,
  NodeStreamOfferOptions,
  NodeStreamOpenResult,
} from '@dominevo/types'
import type { WebSocket } from 'ws'
import { startHarness } from '../../../system/src/kernel/node-streams/__tests__/node-stream-harness.js'
import { createNodeStreamEndpoint } from '../../../system/src/kernel/node-streams/node-stream-session.js'
import { silentLogger } from './hub-fixture.js'

const ADDON = '@dominevo/addon-net-tools'

export interface RealNodeStreams {
  readonly node: AddonNodeStreams
  readonly hub: AddonNodeStreams
  /** Cut the hub's end of the next session once this many frames of bytes from that side were passed on. */
  cutNextAfter(frames: number, from?: 'hub' | 'node'): void
  close(): Promise<void>
}

export async function realNodeStreams(nodeId = 'node-02'): Promise<RealNodeStreams> {
  const harness = await startHarness()
  const waiting = new Map<string, NodeStreamOfferOptions>()
  let serial = 0
  let cut: { readonly frames: number; readonly from: 'opener' | 'offerer' } | null = null

  const splice = async (options: NodeStreamOfferOptions): Promise<NodeStreamOpenResult> => {
    const minted = harness.broker.mint({
      purpose: options.purpose,
      addonId: ADDON,
      openerNodeId: 'hub',
      offererNodeId: nodeId,
    })
    if (minted.kind !== 'minted') throw new Error('no session minted')
    const { sessionId } = minted
    const end = (ws: WebSocket, at: string) =>
      createNodeStreamEndpoint(ws, { sessionId, logger: silentLogger(), nodeId: at })
    const hubEnd = end(harness.dial(minted.opener.token, 'opener', sessionId), 'hub')
    const nodeEnd = end(harness.dial(minted.offerer.token, 'offerer', sessionId), nodeId)
    await Promise.all([hubEnd.spliced, nodeEnd.spliced])
    if (cut !== null) {
      const hubSocket = harness.arrived.get(`${sessionId}:opener`)
      let left = cut.frames
      if (left === 0) hubSocket?.terminate()
      harness.arrived
        .get(`${sessionId}:${cut.from}`)
        ?.on('message', (_data: unknown, isBinary: boolean) => {
          if (isBinary && --left === 0) hubSocket?.terminate()
        })
      cut = null
    }
    void options.handler(nodeEnd.session)
    return { kind: 'session', session: hubEnd.session }
  }

  return {
    node: {
      offer: (options) => {
        const offer: NodeStreamOffer = {
          offerId: `offer-${++serial}`,
          nodeId,
          addonId: ADDON,
          purpose: options.purpose,
          expiresAtMs: Date.now() + 30_000,
        }
        waiting.set(offer.offerId, options)
        return { kind: 'offer', offer }
      },
      open: async () => ({ kind: 'refused', code: 'dial-failed', detail: 'the node only offers' }),
    },
    hub: {
      offer: () => ({ kind: 'refused', code: 'dial-failed', detail: 'the hub only opens' }),
      open: async (offer) => {
        const options = waiting.get(offer.offerId)
        if (options === undefined)
          return { kind: 'refused', code: 'ticket-unknown', detail: 'no such offer' }
        waiting.delete(offer.offerId)
        return splice(options)
      },
    },
    cutNextAfter: (frames, from = 'hub') => {
      cut = { frames, from: from === 'hub' ? 'opener' : 'offerer' }
    },
    close: () => harness.close(),
  }
}
