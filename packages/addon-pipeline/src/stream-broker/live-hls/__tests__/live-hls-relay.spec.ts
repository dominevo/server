/**
 * The LL-HLS relay (planning#1359 P4): the node that holds a camera remuxes it locally and offers
 * the fMP4 units to the hub as a node stream; the hub mirrors them into the SAME ring a local
 * remux fills. Specs drive both ends over a PassThrough pair, then the real producers on top.
 *
 * Disarm: make the source ignore the node's refusal, drop the `endReason` plumb, or stop ending the
 * plane when the relay session ends -> the refusal and break specs fail.
 */
import { Duplex, PassThrough } from 'node:stream'
import type {
  AddonNodeStreams,
  HlsRelayOfferInput,
  HlsRelayOfferReply,
  NodeStreamEnd,
  NodeStreamOffer,
  NodeStreamSession,
} from '@dominevo/types'
import { Fmp4FragmentPlane } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { JpegLiveRefusedError } from '../../jpeg-live/jpeg-live-errors.js'
import { LiveHlsTranscodeRequiredError } from '../egress-live-hls-source.js'
import { createLiveHlsProducers, type LiveHlsSource } from '../live-hls-producers.js'
import { createHlsRelayOfferer } from '../live-hls-relay-offerer.js'
import { createLiveHlsRelaySource, createRoutedLiveHlsSource } from '../live-hls-relay-source.js'
import { encodeHlsRelayUnit, HlsRelayUnitDecoder } from '../live-hls-relay-wire.js'
import { FakeLogger } from './fake-logger.js'
import { fragment, initSegment, NON_SYNC, SYNC } from './fmp4-fixtures.js'

const INIT = initSegment({ videoTrackId: 2, timescale: 90_000 })
const SYNC_PART = fragment({ videoTrackId: 2, durations: [22_500], firstFlags: SYNC })
const DELTA_PART = fragment({ videoTrackId: 2, durations: [22_500], firstFlags: NON_SYNC })
const INPUT: HlsRelayOfferInput = { deviceId: 7, profile: 'low', liveIntent: true }
const OFFER: NodeStreamOffer = {
  offerId: 'o1',
  nodeId: 'agent-1',
  addonId: 'stream-broker',
  purpose: 'hls-relay',
  expiresAtMs: 9_999_999_999_999,
}

interface FakeSession {
  readonly session: NodeStreamSession
  readonly stream: Duplex
  readonly ends: string[]
  finish(reason?: NodeStreamEnd['reason']): void
}

/** `stuck` collects writes and never drains: a link that does not take bytes. */
function fakeSession(stuck?: Buffer[]): FakeSession {
  const stream: Duplex =
    stuck === undefined
      ? new PassThrough()
      : new Duplex({
          highWaterMark: 1,
          write: (chunk: Buffer) => {
            stuck.push(chunk)
          },
          read: () => undefined,
        })
  const ends: string[] = []
  let resolveEnded: (end: NodeStreamEnd) => void = () => undefined
  const ended = new Promise<NodeStreamEnd>((resolve) => {
    resolveEnded = resolve
  })
  const finish = (reason: NodeStreamEnd['reason'] = 'closed-remote'): void =>
    resolveEnded({ reason, bytesIn: 0, bytesOut: 0, durationMs: 1 })
  const session: NodeStreamSession = {
    sessionId: 's1',
    stream,
    end: (reason) => {
      ends.push(reason ?? 'closed-local')
      finish(reason ?? 'closed-local')
    },
    ended,
  }
  return { session, stream, ends, finish }
}

function localSource(plane: Fmp4FragmentPlane, stopped: string[]): LiveHlsSource {
  return {
    plane,
    stop: async () => {
      stopped.push('stopped')
    },
  }
}

describe('hls relay wire', () => {
  it('reassembles units from any chunking and numbers them like the splitter', () => {
    const decoder = new HlsRelayUnitDecoder()
    const wire = Buffer.concat([
      encodeHlsRelayUnit('init', INIT),
      encodeHlsRelayUnit('fragment', SYNC_PART),
      encodeHlsRelayUnit('fragment', DELTA_PART),
    ])
    const out = []
    for (let i = 0; i < wire.length; i += 7) out.push(...decoder.push(wire.subarray(i, i + 7)))
    expect(out.map((u) => [u.kind, u.sequence])).toEqual([
      ['init', 0],
      ['fragment', 1],
      ['fragment', 2],
    ])
    expect(Buffer.from(out[1]?.data ?? new Uint8Array()).equals(Buffer.from(SYNC_PART))).toBe(true)
  })

  it('refuses a corrupt record', () => {
    expect(() => new HlsRelayUnitDecoder().push(Buffer.from([9, 0, 0, 0, 1, 0]))).toThrow(/kind/)
    expect(() => new HlsRelayUnitDecoder().push(Buffer.from([1, 0xff, 0xff, 0xff, 0xff]))).toThrow(
      /record of/,
    )
    expect(() => new HlsRelayUnitDecoder().push(Buffer.from([1, 0, 0, 0, 0]))).toThrow(/record of/)
  })
})

describe('hls relay offerer (the node that holds the source)', () => {
  const rig = (
    over: {
      admit?: () => Promise<
        { admit: true } | { admit: false; reason: 'battery-asleep'; detail: string }
      >
      open?: () => Promise<LiveHlsSource>
      stuck?: Buffer[]
      drainDeadlineMs?: number
      nodeStreams?: AddonNodeStreams | undefined
    } = {},
  ) => {
    const log = new FakeLogger()
    const stopped: string[] = []
    const plane = new Fmp4FragmentPlane()
    plane.publish({ kind: 'init', data: INIT, sequence: 0 })
    const fake = fakeSession(over.stuck)
    let handler: ((s: NodeStreamSession) => unknown) | null = null
    const nodeStreams: AddonNodeStreams = {
      offer: (options) => {
        handler = options.handler
        return { kind: 'offer', offer: OFFER }
      },
      open: async () => ({ kind: 'refused', code: 'offer-unknown', detail: 'unused' }),
    }
    const opens: string[] = []
    const offerer = createHlsRelayOfferer({
      logger: log,
      nodeStreams: 'nodeStreams' in over ? over.nodeStreams : nodeStreams,
      admit: over.admit ?? (async () => ({ admit: true })),
      source: {
        open:
          over.open ??
          (async (_d, _p, intent) => {
            opens.push(intent)
            return localSource(plane, stopped)
          }),
      },
      ...(over.drainDeadlineMs === undefined ? {} : { drainDeadlineMs: over.drainDeadlineMs }),
    })
    return { offerer, log, stopped, plane, fake, opens, open: () => handler?.(fake.session) }
  }

  it("answers this node's admission refusal by name and offers nothing", async () => {
    const r = rig({
      admit: async () => ({ admit: false, reason: 'battery-asleep', detail: 'asleep' }),
    })
    expect(await r.offerer.offer({ ...INPUT, liveIntent: false })).toMatchObject({
      status: 'refused',
      reason: 'battery-asleep',
    })
    expect(r.opens).toEqual([])
  })

  it('names a remux that cannot start (budget, copy) and logs it with the camera', async () => {
    const budget = rig({
      open: async () => {
        throw new JpegLiveRefusedError(7, 'capacity', 'budget spent')
      },
    })
    expect(await budget.offerer.offer(INPUT)).toMatchObject({
      status: 'refused',
      reason: 'capacity',
    })
    const copy = rig({
      open: async () => {
        throw new LiveHlsTranscodeRequiredError(7)
      },
    })
    expect(await copy.offerer.offer(INPUT)).toMatchObject({
      status: 'refused',
      reason: 'source-unavailable',
    })
    expect(copy.log.info).toHaveBeenCalledWith(
      expect.stringContaining('cannot be copied'),
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
    const boom = rig({
      open: async () => {
        throw new Error('spawn failed')
      },
    })
    expect(await boom.offerer.offer(INPUT)).toMatchObject({
      status: 'refused',
      reason: 'producer-failed',
    })
  })

  it('refuses when this process has no node streams', async () => {
    const r = rig({ nodeStreams: undefined })
    expect(await r.offerer.offer(INPUT)).toMatchObject({
      status: 'refused',
      reason: 'source-unavailable',
    })
    expect(r.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('no node streams'),
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
  })

  it('passes the intent to the remux and relays init then parts, releasing the remux at the end', async () => {
    const r = rig()
    expect((await r.offerer.offer({ ...INPUT, liveIntent: false })).status).toBe('offer')
    expect(r.opens).toEqual(['glance'])
    const pumping = r.open()
    const decoder = new HlsRelayUnitDecoder()
    const got: string[] = []
    r.fake.stream.on('data', (c: Buffer) => {
      for (const u of decoder.push(c)) got.push(u.kind)
    })
    r.plane.publish({ kind: 'fragment', data: SYNC_PART, sequence: 1 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(got).toEqual(['init', 'fragment'])
    r.fake.finish()
    await pumping
    expect(r.stopped).toEqual(['stopped'])
  })

  it('a link that never drains ends the relay by name instead of queueing or dropping', async () => {
    const stuck: Buffer[] = []
    const r = rig({ stuck, drainDeadlineMs: 30 })
    await r.offerer.offer(INPUT)
    const pumping = r.open()
    r.plane.publish({ kind: 'fragment', data: SYNC_PART, sequence: 1 })
    await pumping
    expect(r.fake.ends).toEqual(['error'])
    expect(r.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('does not drain'),
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
    expect(r.stopped).toEqual(['stopped'])
  })

  it('a local remux that ends ends the relay session, named', async () => {
    const r = rig()
    await r.offerer.offer(INPUT)
    const pumping = r.open()
    r.plane.end('ffmpeg exited')
    await pumping
    expect(r.fake.ends).toEqual(['error'])
    expect(r.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('local remux ended'),
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
    expect(r.stopped).toEqual(['stopped'])
  })

  it('releases the remux when the hub never opens the offer', async () => {
    vi.useFakeTimers()
    try {
      const r = rig()
      await r.offerer.offer(INPUT)
      await vi.advanceTimersByTimeAsync(16_500)
      expect(r.stopped).toEqual(['stopped'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('hls relay source + producers (the hub)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const hub = (reply: HlsRelayOfferReply = { status: 'offer', offer: OFFER }) => {
    const log = new FakeLogger()
    const fake = fakeSession()
    const offered: HlsRelayOfferInput[] = []
    const nodeStreams: AddonNodeStreams = {
      offer: () => ({ kind: 'refused', code: 'offer-exhausted', detail: 'unused' }),
      open: async () => ({ kind: 'session', session: fake.session }),
    }
    const relay = createLiveHlsRelaySource({
      logger: log,
      nodeStreams: () => nodeStreams,
      offerRelay: async (_nodeId, input) => {
        offered.push(input)
        return reply
      },
    })
    const local = { open: vi.fn(async () => localSource(new Fmp4FragmentPlane(), [])) }
    const source = createRoutedLiveHlsSource({
      local,
      relay,
      remoteOwner: async () => 'agent-1',
    })
    const producers = createLiveHlsProducers({
      logger: log,
      source,
      ring: { maxSegments: 3, maxBytes: 1 << 24, maxOpenSegmentBytes: 1 << 23 },
      partTargetMs: 250,
      idleStopMs: 10_000,
    })
    return { log, fake, offered, producers, local }
  }

  it('a node refusal reaches the caller by name, with the intent asked for, and no remux starts', async () => {
    const h = hub({ status: 'refused', reason: 'battery-asleep', detail: 'asleep' })
    await expect(h.producers.acquire(7, 'low', 'glance')).rejects.toMatchObject({
      name: 'JpegLiveRefusedError',
      reason: 'battery-asleep',
    })
    expect(h.offered).toEqual([{ deviceId: 7, profile: 'low', liveIntent: false }])
    expect(h.producers.size()).toBe(0)
    expect(h.local.open).not.toHaveBeenCalled()
  })

  it('mirrors the relayed units into the ring a local remux would fill', async () => {
    const h = hub()
    const lease = await h.producers.acquire(7, 'low', 'play')
    h.fake.stream.write(
      Buffer.concat([
        encodeHlsRelayUnit('init', INIT),
        encodeHlsRelayUnit('fragment', SYNC_PART),
        encodeHlsRelayUnit('fragment', DELTA_PART),
      ]),
    )
    await vi.advanceTimersByTimeAsync(20)
    expect(lease.ring.initSegment).not.toBeNull()
    const [segment] = lease.ring.snapshot()
    expect(segment?.parts.map((p) => p.index)).toEqual([0, 1])
    expect(h.local.open).not.toHaveBeenCalled()
  })

  it('a relay that breaks mid-session ends the ring with the NAMED reason, releasing waiters', async () => {
    const h = hub()
    const lease = await h.producers.acquire(7, 'low', 'play')
    h.fake.stream.write(
      Buffer.concat([encodeHlsRelayUnit('init', INIT), encodeHlsRelayUnit('fragment', SYNC_PART)]),
    )
    await vi.advanceTimersByTimeAsync(20)
    const waiting = lease.ring.waitForPart(0, 5, 60_000)
    h.fake.finish('closed-remote')
    await vi.advanceTimersByTimeAsync(20)
    await expect(waiting).resolves.toBe('ended')
    expect(lease.ring.ended).toBe('remux-ended: the relay from agent-1 ended (closed-remote)')
    expect(h.producers.size()).toBe(0)
    expect(h.log.warn).toHaveBeenCalledWith(
      'live hls: the remux ended on its own',
      expect.objectContaining({
        tags: { deviceId: 7 },
        meta: expect.objectContaining({
          sourceReason: 'the relay from agent-1 ended (closed-remote)',
        }),
      }),
    )
  })

  it('a corrupt record ends the relay session and the ring', async () => {
    const h = hub()
    const lease = await h.producers.acquire(7, 'low', 'play')
    h.fake.stream.write(Buffer.from([9, 0, 0, 0, 1, 0]))
    await vi.advanceTimersByTimeAsync(20)
    // The producer's teardown then releases the (already ended) session: end() is idempotent.
    expect(h.fake.ends[0]).toBe('error')
    expect(lease.ring.ended).toContain('corrupt relay record')
    // Chunks still in flight after the corrupt one are ignored, not re-judged.
    h.fake.stream.write(Buffer.from([9, 0, 0, 0, 1, 0]))
    await vi.advanceTimersByTimeAsync(20)
    const corruptWarns = h.log.warn.mock.calls.filter(([msg]) =>
      String(msg).includes('corrupt record'),
    )
    expect(corruptWarns).toHaveLength(1)
  })

  it('releasing the last lease stops the relay session after the idle window', async () => {
    const h = hub()
    const lease = await h.producers.acquire(7, 'low', 'play')
    lease.release()
    await vi.advanceTimersByTimeAsync(10_500)
    expect(h.fake.ends).toEqual(['closed-local'])
  })

  it('a camera this node owns is remuxed locally, never relayed', async () => {
    const h = hub()
    const local = { open: vi.fn(async () => localSource(new Fmp4FragmentPlane(), [])) }
    const source = createRoutedLiveHlsSource({
      local,
      relay: createLiveHlsRelaySource({
        logger: h.log,
        nodeStreams: () => undefined,
        offerRelay: async () => ({ status: 'refused', reason: 'no-source', detail: 'x' }),
      }),
      remoteOwner: async () => null,
    })
    await source.open(7, 'low', 'play')
    expect(local.open).toHaveBeenCalledWith(7, 'low', 'play')
  })
})
