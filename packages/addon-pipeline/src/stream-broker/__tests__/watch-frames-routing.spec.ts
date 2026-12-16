/**
 * Where a watch picture is produced (planning#1282 P3c): on this node when it owns the camera
 * source, relayed from the ingest owner when another node does — never a second pull of the video.
 */
import type {
  AddonApi,
  AddonNodeStreams,
  IScopedLogger,
  NodeStreamOffer,
  NodeStreamSession,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'

import { JpegFramePlane } from '../jpeg-live/jpeg-frame-plane.js'
import { StreamBrokerManager } from '../stream-broker/stream-broker-manager.js'

function logger(): IScopedLogger {
  const l = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  } as unknown as IScopedLogger
  return l
}

const OFFER: NodeStreamOffer = {
  offerId: 'o',
  nodeId: 'agent-1',
  addonId: 'stream-broker',
  purpose: 'jpeg-relay',
  expiresAtMs: 9_999_999_999_999,
}
const REQUEST = { deviceId: 7, slot: 'mid', width: 320, fps: 2, liveIntent: true } as const

function rig(ownerNodeId: string) {
  const manager = new StreamBrokerManager(logger())
  const local = vi.spyOn(manager, 'acquireJpegFrames').mockResolvedValue({
    pipelineKey: 'egress:jpeg:7:mid:320:2',
    plane: new JpegFramePlane(),
  })
  const released = vi.spyOn(manager, 'releaseEgressTranscode').mockResolvedValue({
    released: true,
    refcount: 0,
  })
  const offerRelay = vi.fn(async () => ({ status: 'offer' as const, offer: OFFER }))
  const api = {
    pipelineOrchestrator: { getIngestOwner: { query: vi.fn(async () => ({ ownerNodeId })) } },
    streamBroker: { offerJpegRelay: { mutate: offerRelay } },
  } as unknown as AddonApi
  const opened: NodeStreamOffer[] = []
  const nodeStreams: AddonNodeStreams = {
    offer: () => ({ kind: 'refused', code: 'offer-exhausted', detail: '' }),
    open: async (offer) => {
      opened.push(offer)
      const session = {
        sessionId: 's',
        stream: { on: vi.fn() },
        end: vi.fn(),
        ended: new Promise(() => undefined),
      } as unknown as NodeStreamSession
      return { kind: 'session', session }
    },
  }
  manager.setApiAccess(api, 'hub-node')
  manager.setNodeStreams(nodeStreams)
  return { manager, local, released, offerRelay, opened }
}

describe('acquireWatchFrames', () => {
  it('cuts the picture here when this node owns the source', async () => {
    const r = rig('hub-node')
    const lease = await r.manager.acquireWatchFrames(REQUEST)
    expect(r.local).toHaveBeenCalledTimes(1)
    expect(r.offerRelay).not.toHaveBeenCalled()
    await r.manager.releaseWatchFrames(lease.pipelineKey)
    expect(r.released).toHaveBeenCalledWith({ pipelineKey: 'egress:jpeg:7:mid:320:2' })
  })

  it('relays from the ingest owner when another node holds the source', async () => {
    const r = rig('agent-1')
    const lease = await r.manager.acquireWatchFrames(REQUEST)
    expect(r.local).not.toHaveBeenCalled()
    expect(r.offerRelay).toHaveBeenCalledTimes(1)
    expect(r.opened).toEqual([OFFER])
    await r.manager.releaseWatchFrames(lease.pipelineKey)
    // A relay lease is the relay's to release, never the local ffmpeg refcount.
    expect(r.released).not.toHaveBeenCalled()
  })
})
