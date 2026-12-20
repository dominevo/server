import type { IScopedLogger } from '@dominevo/types'
import { Fmp4FragmentPlane } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createLiveHlsProducers,
  type LiveHlsSource,
  type LiveHlsSourcePort,
} from '../live-hls-producers.js'
import { fragment, initSegment, NON_SYNC, SYNC } from './fmp4-fixtures.js'

const INIT = initSegment({ videoTrackId: 2, timescale: 90_000 })
const SYNC_PART = fragment({ videoTrackId: 2, durations: [22_500], firstFlags: SYNC })
const DELTA_PART = fragment({ videoTrackId: 2, durations: [22_500], firstFlags: NON_SYNC })

function logger(): IScopedLogger & { warn: ReturnType<typeof vi.fn> } {
  const log = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => log,
    withTags: () => log,
  }
  return log as unknown as IScopedLogger & { warn: ReturnType<typeof vi.fn> }
}

interface Rig {
  readonly producers: ReturnType<typeof createLiveHlsProducers>
  readonly planes: Fmp4FragmentPlane[]
  readonly opened: { deviceId: number; profile: string }[]
  readonly stopped: number[]
  readonly log: ReturnType<typeof logger>
}

function rig(over: { fail?: Error } = {}): Rig {
  const planes: Fmp4FragmentPlane[] = []
  const opened: { deviceId: number; profile: string }[] = []
  const stopped: number[] = []
  const log = logger()
  const source: LiveHlsSourcePort = {
    open: async (deviceId, profile): Promise<LiveHlsSource> => {
      if (over.fail !== undefined) throw over.fail
      opened.push({ deviceId, profile })
      const plane = new Fmp4FragmentPlane()
      planes.push(plane)
      plane.publish({ kind: 'init', data: INIT, sequence: 0 })
      return {
        plane,
        stop: async () => {
          stopped.push(deviceId)
        },
      }
    },
  }
  const producers = createLiveHlsProducers({
    logger: log,
    source,
    ring: { maxSegments: 3, maxBytes: 24 * 1024 * 1024 },
    partTargetMs: 250,
    idleStopMs: 10_000,
  })
  return { producers, planes, opened, stopped, log }
}

function publish(plane: Fmp4FragmentPlane, sequence: number, data: Uint8Array): void {
  plane.publish({ kind: 'fragment', data, sequence })
}

describe('live hls producers', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('starts ONE remux per camera x profile and feeds the ring with numbered parts', async () => {
    const h = rig()
    const a = await h.producers.acquire(101, 'low')
    const b = await h.producers.acquire(101, 'low')
    expect(h.opened).toEqual([{ deviceId: 101, profile: 'low' }])
    expect(a.ring).toBe(b.ring)
    await h.producers.acquire(101, 'high')
    expect(h.opened).toHaveLength(2)

    publish(h.planes[0]!, 1, SYNC_PART)
    publish(h.planes[0]!, 2, DELTA_PART)
    publish(h.planes[0]!, 3, SYNC_PART)
    await vi.advanceTimersByTimeAsync(0)

    expect(a.ring.initSegment).not.toBeNull()
    expect(a.ring.snapshot().map((s) => [s.msn, s.parts.length, s.complete])).toEqual([
      [0, 2, true],
      [1, 1, false],
    ])
    expect(a.ring.snapshot()[0]?.durationMs).toBe(500)
  })

  it('stops the remux idleStopMs after the LAST session leaves, not before', async () => {
    const h = rig()
    const a = await h.producers.acquire(101, 'low')
    const b = await h.producers.acquire(101, 'low')

    a.release()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(h.stopped).toEqual([])

    b.release()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(h.stopped).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(h.stopped).toEqual([101])
    expect(h.producers.size()).toBe(0)
  })

  it('a session that returns inside the idle window keeps the same remux alive', async () => {
    const h = rig()
    const a = await h.producers.acquire(101, 'low')
    a.release()
    await vi.advanceTimersByTimeAsync(9_000)
    const b = await h.producers.acquire(101, 'low')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(h.stopped).toEqual([])
    expect(h.opened).toHaveLength(1)
    expect(b.ring).toBe(a.ring)
  })

  it('release is idempotent: a double release does not arm the stop under another session', async () => {
    const h = rig()
    const a = await h.producers.acquire(101, 'low')
    await h.producers.acquire(101, 'low')
    a.release()
    a.release()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(h.stopped).toEqual([])
  })

  it('a remux that ends on its own is removed: ring ended, waiters released, next acquire starts fresh', async () => {
    const h = rig()
    const lease = await h.producers.acquire(101, 'low')
    publish(h.planes[0]!, 1, SYNC_PART)
    const waiting = lease.ring.waitForPart(0, 4, 60_000)
    h.planes[0]!.end('the fragment child exited')
    await vi.advanceTimersByTimeAsync(0)

    await expect(waiting).resolves.toMatch(/ended|disposed/)
    expect(h.producers.size()).toBe(0)
    expect(h.log.warn).toHaveBeenCalledWith(
      'live hls: the remux ended on its own',
      expect.objectContaining({ tags: { deviceId: 101 } }),
    )
    await h.producers.acquire(101, 'low')
    expect(h.opened).toHaveLength(2)
  })

  it('drops a fragment it cannot read a duration from, loudly, and keeps going', async () => {
    const h = rig()
    const lease = await h.producers.acquire(101, 'low')
    publish(h.planes[0]!, 1, fragment({ videoTrackId: 9, durations: [100], firstFlags: SYNC }))
    publish(h.planes[0]!, 2, SYNC_PART)
    await vi.advanceTimersByTimeAsync(0)
    expect(lease.ring.snapshot()).toHaveLength(1)
    expect(h.log.warn).toHaveBeenCalledWith(
      'live hls: a fragment carries no readable video duration — dropped',
      expect.objectContaining({ tags: { deviceId: 101 } }),
    )
  })

  it('a source that cannot open rejects the acquire and leaves nothing behind', async () => {
    const h = rig({ fail: new Error('no copy') })
    await expect(h.producers.acquire(101, 'low')).rejects.toThrow('no copy')
    expect(h.producers.size()).toBe(0)
  })

  it('dispose stops every producer', async () => {
    const h = rig()
    await h.producers.acquire(101, 'low')
    await h.producers.acquire(102, 'low')
    await h.producers.dispose()
    expect(h.stopped.sort()).toEqual([101, 102])
  })
})
