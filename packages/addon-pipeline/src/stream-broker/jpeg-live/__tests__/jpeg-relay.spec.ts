import { Duplex, PassThrough } from 'node:stream'
import type {
  AddonNodeStreams,
  IScopedLogger,
  NodeStreamEnd,
  NodeStreamOffer,
  NodeStreamSession,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'

import type { JpegFrameRequest } from '../../stream-broker/egress-transcode-manager.js'
import { JpegFramePlane } from '../jpeg-frame-plane.js'
import { JpegLiveRefusedError } from '../jpeg-live-errors.js'
import { createJpegRelayClient } from '../jpeg-relay-client.js'
import { createJpegRelayOfferer } from '../jpeg-relay-offerer.js'
import { encodeJpegRelayFrame, JpegRelayFrameDecoder } from '../jpeg-relay-wire.js'

function logger(): IScopedLogger {
  const l = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
  } as unknown as IScopedLogger
  return l
}

const REQUEST: JpegFrameRequest = { deviceId: 7, slot: 'mid', width: 320, fps: 2, liveIntent: true }
const OFFER: NodeStreamOffer = {
  offerId: 'o1',
  nodeId: 'agent-1',
  addonId: 'stream-broker',
  purpose: 'jpeg-relay',
  expiresAtMs: 9_999_999_999_999,
}
const jpeg = (n: number): Buffer => Buffer.from([0xff, 0xd8, n, 0xff, 0xd9])

interface FakeSession {
  readonly session: NodeStreamSession
  readonly stream: Duplex
  readonly ends: string[]
  finish(reason?: NodeStreamEnd['reason']): void
}

function fakeSession(stuck?: Buffer[]): FakeSession {
  const stream: Duplex =
    stuck === undefined
      ? new PassThrough()
      : new Duplex({
          // Never completes a write: a link that does not drain.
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

describe('jpeg relay wire', () => {
  it('reassembles records from any chunking and refuses a corrupt length', () => {
    const decoder = new JpegRelayFrameDecoder()
    const wire = Buffer.concat([encodeJpegRelayFrame(jpeg(1)), encodeJpegRelayFrame(jpeg(2))])
    const out: Buffer[] = []
    for (let i = 0; i < wire.length; i += 3) out.push(...decoder.push(wire.subarray(i, i + 3)))
    expect(out).toHaveLength(2)
    expect(out[1]?.equals(jpeg(2))).toBe(true)
    expect(() => new JpegRelayFrameDecoder().push(Buffer.from([0xff, 0xff, 0xff, 0xff]))).toThrow()
    expect(() => new JpegRelayFrameDecoder().push(Buffer.from([0, 0, 0, 0]))).toThrow()
  })
})

describe('jpeg relay offerer (the node that holds the source)', () => {
  const rig = (
    acquire: () => Promise<{ pipelineKey: string; plane: JpegFramePlane }>,
    stuck?: Buffer[],
  ) => {
    const released: string[] = []
    const fake = fakeSession(stuck)
    let handler: ((s: NodeStreamSession) => unknown) | null = null
    const nodeStreams: AddonNodeStreams = {
      offer: (options) => {
        handler = options.handler
        return { kind: 'offer', offer: OFFER }
      },
      open: async () => ({ kind: 'refused', code: 'offer-unknown', detail: 'unused' }),
    }
    const offerer = createJpegRelayOfferer({
      logger: logger(),
      nodeStreams,
      acquire,
      release: async (key) => {
        released.push(key)
      },
    })
    return { offerer, released, fake, open: () => handler?.(fake.session) }
  }

  it('answers a refusal by name when the picture cannot be had, and offers nothing', async () => {
    const r = rig(async () => {
      throw new JpegLiveRefusedError(7, 'battery-asleep', 'asleep')
    })
    const reply = await r.offerer.offer(REQUEST)
    expect(reply).toMatchObject({ status: 'refused', reason: 'battery-asleep' })
    expect(r.released).toEqual([])
  })

  it('relays the latest frames only and drops a frame the link has not drained', async () => {
    const plane = new JpegFramePlane()
    const r = rig(async () => ({ pipelineKey: 'k', plane }))
    expect((await r.offerer.offer(REQUEST)).status).toBe('offer')
    const pumping = r.open()
    const received: Buffer[] = []
    const decoder = new JpegRelayFrameDecoder()
    r.fake.stream.on('data', (c: Buffer) => received.push(...decoder.push(c)))
    plane.publish(jpeg(1))
    await new Promise((resolve) => setTimeout(resolve, 20))
    plane.publish(jpeg(2))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(received.map((f) => f[2])).toEqual([1, 2])
    r.fake.finish()
    await pumping
    expect(r.released).toEqual(['k'])
  })

  it('never queues behind a link that does not drain: the newer pictures are skipped', async () => {
    const plane = new JpegFramePlane()
    const written: Buffer[] = []
    const r = rig(async () => ({ pipelineKey: 'k', plane }), written)
    await r.offerer.offer(REQUEST)
    const pumping = r.open()
    for (const n of [1, 2, 3, 4]) {
      plane.publish(jpeg(n))
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(written).toHaveLength(1)
    // Nothing waits behind the first record: the buffered bytes are ONE frame, not four.
    expect(r.fake.stream.writableLength).toBe(encodeJpegRelayFrame(jpeg(1)).length)
    r.fake.finish()
    await pumping
  })

  it('ends the session when the local producer ends, and releases once', async () => {
    const plane = new JpegFramePlane()
    const r = rig(async () => ({ pipelineKey: 'k', plane }))
    await r.offerer.offer(REQUEST)
    const pumping = r.open()
    plane.end('child died')
    await pumping
    expect(r.fake.ends).toEqual(['error'])
    expect(r.released).toEqual(['k'])
  })

  it('releases the reference of an offer the hub never opened', async () => {
    vi.useFakeTimers()
    try {
      const r = rig(async () => ({ pipelineKey: 'k', plane: new JpegFramePlane() }))
      await r.offerer.offer(REQUEST)
      await vi.advanceTimersByTimeAsync(16_500)
      expect(r.released).toEqual(['k'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('jpeg relay offerer — link failures and the lapse timer', () => {
  const offerRig = (plane: JpegFramePlane) => {
    const fake = fakeSession()
    const log = logger()
    let handler: ((s: NodeStreamSession) => unknown) | null = null
    const offerer = createJpegRelayOfferer({
      logger: log,
      nodeStreams: {
        offer: (options) => {
          handler = options.handler
          return { kind: 'offer', offer: OFFER }
        },
        open: async () => ({ kind: 'refused', code: 'offer-unknown', detail: 'unused' }),
      },
      acquire: async () => ({ pipelineKey: 'k', plane }),
      release: async () => undefined,
    })
    return { offerer, fake, log, open: () => handler?.(fake.session) }
  }

  it('ends the relay and logs with the device when the link errors', async () => {
    const r = offerRig(new JpegFramePlane())
    await r.offerer.offer(REQUEST)
    const pumping = r.open()
    r.fake.stream.emit('error', new Error('link reset'))
    await pumping
    expect(r.fake.ends).toContain('error')
    expect(r.log.warn).toHaveBeenCalledWith(
      'jpeg relay: the link failed',
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
  })

  it('clears the lapse timer once the hub opens the offer', async () => {
    vi.useFakeTimers()
    try {
      const plane = new JpegFramePlane()
      plane.end('done')
      const r = offerRig(plane)
      await r.offerer.offer(REQUEST)
      expect(vi.getTimerCount()).toBe(1)
      await r.open()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('jpeg relay client (the hub)', () => {
  const rig = () => {
    const sessions: FakeSession[] = []
    const asked: string[] = []
    const nodeStreams: AddonNodeStreams = {
      offer: () => ({ kind: 'refused', code: 'offer-exhausted', detail: 'unused' }),
      open: async () => {
        const f = fakeSession()
        sessions.push(f)
        return { kind: 'session', session: f.session }
      },
    }
    const client = createJpegRelayClient({
      logger: logger(),
      nodeStreams,
      offerRelay: async (nodeId) => {
        asked.push(nodeId)
        return { status: 'offer', offer: OFFER }
      },
    })
    return { client, sessions, asked }
  }

  it('mirrors relayed pictures into a plane, one relay for every holder of the key', async () => {
    const r = rig()
    const a = await r.client.acquire('agent-1', REQUEST)
    const b = await r.client.acquire('agent-1', REQUEST)
    expect(b.pipelineKey).toBe(a.pipelineKey)
    expect(r.asked).toEqual(['agent-1'])
    r.sessions[0]?.stream.write(encodeJpegRelayFrame(jpeg(5)))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(a.plane.latest()?.data[2]).toBe(5)
    await r.client.release(a.pipelineKey)
    expect(r.sessions[0]?.ends).toEqual([])
    await r.client.release(b.pipelineKey)
    expect(r.sessions[0]?.ends).toEqual(['closed-local'])
  })

  it('names the node refusal and never opens a stream for it', async () => {
    const client = createJpegRelayClient({
      logger: logger(),
      nodeStreams: {
        offer: () => ({ kind: 'refused', code: 'offer-exhausted', detail: '' }),
        open: async () => {
          throw new Error('must not open')
        },
      },
      offerRelay: async () => ({ status: 'refused', reason: 'battery-asleep', detail: 'asleep' }),
    })
    await expect(client.acquire('agent-1', REQUEST)).rejects.toMatchObject({
      reason: 'battery-asleep',
    })
  })

  it('maps a node-stream exhaustion to capacity', async () => {
    const client = createJpegRelayClient({
      logger: logger(),
      nodeStreams: {
        offer: () => ({ kind: 'refused', code: 'offer-exhausted', detail: '' }),
        open: async () => ({ kind: 'refused', code: 'node-sessions-exhausted', detail: 'full' }),
      },
      offerRelay: async () => ({ status: 'offer', offer: OFFER }),
    })
    await expect(client.acquire('agent-1', REQUEST)).rejects.toMatchObject({ reason: 'capacity' })
  })

  it('ends the mirror plane when the relay drops, and a replacement lease survives the old one release', async () => {
    const r = rig()
    const dead = await r.client.acquire('agent-1', REQUEST)
    r.sessions[0]?.finish('peer-lost')
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(dead.plane.ended).not.toBeNull()
    const fresh = await r.client.acquire('agent-1', REQUEST)
    expect(fresh.pipelineKey).not.toBe(dead.pipelineKey)
    expect(r.asked).toHaveLength(2)
    // The session re-acquires before it releases the dead lease: that release must not close the new relay.
    await r.client.release(dead.pipelineKey)
    expect(r.sessions[1]?.ends).toEqual([])
    expect(await r.client.release('egress:jpeg:7:mid:320:2')).toBe(false)
  })

  it('ends the relay and logs with the device when the link errors', async () => {
    const r = rig()
    await r.client.acquire('agent-1', REQUEST)
    r.sessions[0]?.stream.emit('error', new Error('link reset'))
    expect(r.sessions[0]?.ends).toEqual(['error'])
  })

  it('drops a corrupt record by ending the relay', async () => {
    const r = rig()
    await r.client.acquire('agent-1', REQUEST)
    r.sessions[0]?.stream.write(Buffer.from([0xff, 0xff, 0xff, 0xff]))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(r.sessions[0]?.ends).toEqual(['error'])
  })
})
