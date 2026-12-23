/**
 * The LL-HLS relay at its REAL wiring points (planning#1359 P4): the `StreamBrokerManager` that
 * `addon.ts` registers as the `stream-broker` provider is what answers the cap method
 * `offerHlsRelay`, and it is what the hub's HLS plane calls (`offerHlsRelayAt`) for a camera held
 * by another node. The relay's own logic is covered in `live-hls/__tests__/live-hls-relay.spec.ts`;
 * these specs prove the manager hands it the right ports.
 *
 * Disarm (each one by removing the wiring, then restoring it):
 *   - `offerHlsRelay` builds its offerer without `nodeStreams: this.nodeStreams` -> the offer is
 *     refused `no node streams`;
 *   - `admit: (admit) => this.admitLiveHls(admit)` replaced by an always-admit -> the admission
 *     refusal row serves a remux;
 *   - `source` reads another egress than `this.liveHlsEgress()` -> the remux is never asked of it;
 *   - `offerHlsRelayAt` drops `nodePin(nodeId)` -> the pinned-call row fails;
 *   - `remoteLiveHlsOwner` stops asking the ingest owner -> the owner rows fail.
 */
import {
  type AddonApi,
  type AddonNodeStreams,
  HLS_RELAY_PURPOSE,
  type HlsRelayOfferInput,
  type IScopedLogger,
  type NodeStreamOffer,
  nodePin,
} from '@dominevo/types'
import { Fmp4FragmentPlane } from '@dominevo/types/node'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LiveHlsEgressPort } from '../live-hls/egress-live-hls-source.js'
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

const INPUT: HlsRelayOfferInput = { deviceId: 7, profile: 'low', liveIntent: true }
const OFFER: NodeStreamOffer = {
  offerId: 'o1',
  nodeId: 'agent-1',
  addonId: 'stream-broker',
  purpose: HLS_RELAY_PURPOSE,
  expiresAtMs: 9_999_999_999_999,
}

afterEach(() => vi.useRealTimers())

function ownerApi(ownerNodeId: string, offerHlsRelay = vi.fn()): AddonApi {
  return {
    pipelineOrchestrator: { getIngestOwner: { query: vi.fn(async () => ({ ownerNodeId })) } },
    streamBroker: { offerHlsRelay: { mutate: offerHlsRelay } },
  } as unknown as AddonApi
}

describe('StreamBrokerManager.offerHlsRelayAt (the hub asks the node that holds the camera)', () => {
  it('is the pinned cap call `streamBroker.offerHlsRelay` on THAT node, with the input unchanged', async () => {
    const reply = { status: 'offer' as const, offer: OFFER }
    const mutate = vi.fn(async () => reply)
    const manager = new StreamBrokerManager(logger())
    manager.setApiAccess(ownerApi('agent-1', mutate), 'hub-node')
    expect(await manager.offerHlsRelayAt('agent-1', INPUT)).toEqual(reply)
    expect(mutate).toHaveBeenCalledTimes(1)
    expect(mutate).toHaveBeenCalledWith(INPUT, nodePin('agent-1'))
  })

  it('without api access the answer is a named refusal, never a throw', async () => {
    const manager = new StreamBrokerManager(logger())
    expect(await manager.offerHlsRelayAt('agent-1', INPUT)).toEqual({
      status: 'refused',
      reason: 'source-unavailable',
      detail: 'no api access',
    })
  })
})

describe('StreamBrokerManager.remoteLiveHlsOwner and admitLiveHls (which node judges)', () => {
  it('names the ingest owner when it is another node, and nobody when it is this one', async () => {
    const remote = new StreamBrokerManager(logger())
    remote.setApiAccess(ownerApi('agent-1'), 'hub-node')
    expect(await remote.remoteLiveHlsOwner()).toBe('agent-1')
    const own = new StreamBrokerManager(logger())
    own.setApiAccess(ownerApi('hub-node'), 'hub-node')
    expect(await own.remoteLiveHlsOwner()).toBeNull()
  })

  it("a camera held elsewhere is admitted here and judged by the owner's offer, never answered remote", async () => {
    const manager = new StreamBrokerManager(logger())
    manager.setApiAccess(ownerApi('agent-1'), 'hub-node')
    expect(await manager.admitLiveHls({ deviceId: 7, profile: 'low', intent: 'play' })).toEqual({
      admit: true,
    })
  })

  it('a local camera with no slot for the asked profile is refused `no-source`', async () => {
    const manager = new StreamBrokerManager(logger())
    manager.setApiAccess(ownerApi('hub-node'), 'hub-node')
    const verdict = await manager.admitLiveHls({ deviceId: 7, profile: 'low', intent: 'play' })
    expect(verdict).toMatchObject({ admit: false, reason: 'no-source' })
  })
})

describe('StreamBrokerManager.offerHlsRelay (the cap method an agent answers)', () => {
  function egressRig() {
    const requests: unknown[] = []
    const released: string[] = []
    const egress: LiveHlsEgressPort = {
      previewCopy: () => ({ copy: true, unsatisfied: [], factsKnown: true }),
      acquireFragments: async (request) => {
        requests.push(request)
        return {
          pipelineKey: 'egress:hls-relay-1',
          plane: new Fmp4FragmentPlane(),
          decodeHwAccel: null,
          fragmentLengthEnforced: false,
        }
      },
      release: async ({ pipelineKey }) => {
        released.push(pipelineKey)
        return { released: true, refcount: 0 }
      },
    }
    return { egress, requests, released }
  }

  function nodeStreamsRig(result: ReturnType<AddonNodeStreams['offer']>) {
    const offers: Parameters<AddonNodeStreams['offer']>[0][] = []
    const nodeStreams: AddonNodeStreams = {
      offer: (options) => {
        offers.push(options)
        return result
      },
      open: async () => ({ kind: 'refused', code: 'offer-exhausted', detail: '' }),
    }
    return { nodeStreams, offers }
  }

  it('without node streams the offer is refused by name', async () => {
    const manager = new StreamBrokerManager(logger())
    vi.spyOn(manager, 'admitLiveHls').mockResolvedValue({ admit: true })
    expect(await manager.offerHlsRelay(INPUT)).toEqual({
      status: 'refused',
      reason: 'source-unavailable',
      detail: 'no node streams',
    })
  })

  it("this node's admission is the one asked, and its refusal is the reply: no remux, no offer", async () => {
    const manager = new StreamBrokerManager(logger())
    const rig = egressRig()
    const streams = nodeStreamsRig({ kind: 'offer', offer: OFFER })
    manager.setNodeStreams(streams.nodeStreams)
    vi.spyOn(manager, 'liveHlsEgress').mockReturnValue(rig.egress)
    const admit = vi
      .spyOn(manager, 'admitLiveHls')
      .mockResolvedValue({
        admit: false,
        reason: 'battery-asleep',
        detail: 'battery camera asleep',
      })
    expect(await manager.offerHlsRelay({ ...INPUT, liveIntent: false })).toEqual({
      status: 'refused',
      reason: 'battery-asleep',
      detail: 'battery camera asleep',
    })
    expect(admit).toHaveBeenCalledWith({ deviceId: 7, profile: 'low', intent: 'glance' })
    expect(rig.requests).toEqual([])
    expect(streams.offers).toEqual([])
  })

  it("an admitted offer remuxes through THIS node's egress as a part cut and offers the units as an hls-relay node stream", async () => {
    const manager = new StreamBrokerManager(logger())
    const rig = egressRig()
    const streams = nodeStreamsRig({ kind: 'offer', offer: OFFER })
    manager.setNodeStreams(streams.nodeStreams)
    vi.spyOn(manager, 'liveHlsEgress').mockReturnValue(rig.egress)
    vi.spyOn(manager, 'admitLiveHls').mockResolvedValue({ admit: true })
    expect(await manager.offerHlsRelay(INPUT)).toEqual({ status: 'offer', offer: OFFER })
    expect(rig.requests).toHaveLength(1)
    expect(rig.requests[0]).toMatchObject({ cut: 'part' })
    expect(streams.offers).toHaveLength(1)
    expect(streams.offers[0]).toMatchObject({ purpose: HLS_RELAY_PURPOSE })
  })

  it('an offer the node-stream plane refuses gives the remux back and answers `capacity`', async () => {
    const manager = new StreamBrokerManager(logger())
    const rig = egressRig()
    const streams = nodeStreamsRig({ kind: 'refused', code: 'offer-exhausted', detail: 'full' })
    manager.setNodeStreams(streams.nodeStreams)
    vi.spyOn(manager, 'liveHlsEgress').mockReturnValue(rig.egress)
    vi.spyOn(manager, 'admitLiveHls').mockResolvedValue({ admit: true })
    expect(await manager.offerHlsRelay(INPUT)).toMatchObject({
      status: 'refused',
      reason: 'capacity',
    })
    expect(rig.released).toEqual(['egress:hls-relay-1'])
  })

  it('an offer the hub never opens gives the remux back when it lapses', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const manager = new StreamBrokerManager(logger())
    const rig = egressRig()
    manager.setNodeStreams(nodeStreamsRig({ kind: 'offer', offer: OFFER }).nodeStreams)
    vi.spyOn(manager, 'liveHlsEgress').mockReturnValue(rig.egress)
    vi.spyOn(manager, 'admitLiveHls').mockResolvedValue({ admit: true })
    await manager.offerHlsRelay(INPUT)
    expect(rig.released).toEqual([])
    await vi.advanceTimersByTimeAsync(16_500)
    expect(rig.released).toEqual(['egress:hls-relay-1'])
  })
})
