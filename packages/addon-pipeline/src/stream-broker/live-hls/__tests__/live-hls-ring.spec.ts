import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LiveHlsRing, OPEN_SEGMENT_OVERFLOW } from '../live-hls-ring.js'

const OPTIONS = {
  maxSegments: 3,
  maxBytes: 24 * 1024 * 1024,
  maxOpenSegmentBytes: 12 * 1024 * 1024,
}

function bytes(n: number): Uint8Array {
  return new Uint8Array(n)
}

const SYNC_PART = { durationMs: 250, independent: true }
const DELTA_PART = { durationMs: 250, independent: false }

/** One segment: a sync part then `deltas` delta parts. */
function addSegment(ring: LiveHlsRing, deltas: number, partBytes = 10): void {
  ring.addPart(bytes(partBytes), SYNC_PART)
  for (let i = 0; i < deltas; i++) ring.addPart(bytes(partBytes), DELTA_PART)
}

describe('LiveHlsRing numbering', () => {
  it('opens a segment on each sync part and counts parts inside it', () => {
    const ring = new LiveHlsRing(OPTIONS)
    expect(ring.addPart(bytes(1), SYNC_PART)).toEqual({ msn: 0, index: 0 })
    expect(ring.addPart(bytes(1), DELTA_PART)).toEqual({ msn: 0, index: 1 })
    expect(ring.addPart(bytes(1), DELTA_PART)).toEqual({ msn: 0, index: 2 })
    expect(ring.addPart(bytes(1), SYNC_PART)).toEqual({ msn: 1, index: 0 })
    const [first, second] = ring.snapshot()
    expect(first?.complete).toBe(true)
    expect(first?.parts).toHaveLength(3)
    expect(second?.complete).toBe(false)
  })

  it('drops parts that arrive before the first sync part, and counts them', () => {
    const ring = new LiveHlsRing(OPTIONS)
    expect(ring.addPart(bytes(1), DELTA_PART)).toBeNull()
    expect(ring.addPart(bytes(1), DELTA_PART)).toBeNull()
    expect(ring.leadingDropped).toBe(2)
    expect(ring.snapshot()).toEqual([])
    expect(ring.addPart(bytes(1), SYNC_PART)).toEqual({ msn: 0, index: 0 })
  })

  it('sums a segment duration from its parts and serves the concatenated bytes once complete', () => {
    const ring = new LiveHlsRing(OPTIONS)
    ring.addPart(Uint8Array.from([1, 2]), SYNC_PART)
    ring.addPart(Uint8Array.from([3]), DELTA_PART)
    expect(ring.getSegment(0)).toBeNull()
    ring.addPart(bytes(1), SYNC_PART)
    expect(ring.getSegment(0)).toEqual(Uint8Array.from([1, 2, 3]))
    expect(ring.snapshot()[0]?.durationMs).toBe(500)
  })
})

describe('LiveHlsRing eviction', () => {
  it('keeps at most maxSegments complete segments plus the open one, and never repeats an msn', () => {
    const ring = new LiveHlsRing({ ...OPTIONS, maxSegments: 3 })
    for (let i = 0; i < 6; i++) addSegment(ring, 1)
    const msns = ring.snapshot().map((s) => s.msn)
    expect(msns).toEqual([2, 3, 4, 5])
    expect(ring.snapshot().filter((s) => s.complete)).toHaveLength(3)
    expect(ring.evicted).toBe(2)
    expect(ring.getPart(1, 0)).toBeNull()
    expect(ring.getPart(2, 0)).not.toBeNull()
  })

  it('evicts oldest-first to honour the byte ceiling but keeps one complete segment', () => {
    const ring = new LiveHlsRing({
      maxSegments: 10,
      maxBytes: 100,
      maxOpenSegmentBytes: 100,
    })
    for (let i = 0; i < 5; i++) addSegment(ring, 1, 30)
    // 4 complete segments and an open one, 60 B each, would be 300 B; the ceiling is 100 B.
    const snapshot = ring.snapshot()
    expect(snapshot.filter((s) => s.complete)).toHaveLength(1)
    expect(snapshot[snapshot.length - 1]?.complete).toBe(false)
    expect(ring.retainedBytes).toBe(60 + 60)
  })

  it('counts the init segment against the bytes and replaces it without double counting', () => {
    const ring = new LiveHlsRing(OPTIONS)
    ring.setInit(bytes(40))
    ring.setInit(bytes(30))
    expect(ring.retainedBytes).toBe(30)
  })
})

describe('LiveHlsRing blocking reload', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('resolves immediately for a part that exists, and for a segment already evicted', async () => {
    const ring = new LiveHlsRing({ ...OPTIONS, maxSegments: 1 })
    for (let i = 0; i < 4; i++) addSegment(ring, 1)
    await expect(ring.waitForPart(3, 1, 1000)).resolves.toBe('ready')
    await expect(ring.waitForPart(0, 0, 1000)).resolves.toBe('ready')
  })

  it('holds a request for the NEXT part until it is added', async () => {
    const ring = new LiveHlsRing(OPTIONS)
    ring.addPart(bytes(1), SYNC_PART)
    const wait = ring.waitForPart(0, 1, 5000)
    let settled = false
    void wait.then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(settled).toBe(false)
    ring.addPart(bytes(1), DELTA_PART)
    await expect(wait).resolves.toBe('ready')
  })

  it('holds a request for a whole segment until that segment is complete', async () => {
    const ring = new LiveHlsRing(OPTIONS)
    ring.addPart(bytes(1), SYNC_PART)
    ring.addPart(bytes(1), DELTA_PART)
    const wait = ring.waitForPart(0, null, 5000)
    ring.addPart(bytes(1), DELTA_PART)
    let settled = false
    void wait.then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    ring.addPart(bytes(1), SYNC_PART)
    await expect(wait).resolves.toBe('ready')
  })

  it('answers SUPERSEDED when the hinted part opens the next segment instead', async () => {
    const ring = new LiveHlsRing(OPTIONS)
    ring.addPart(bytes(1), SYNC_PART)
    ring.addPart(bytes(1), DELTA_PART)
    // The preload hint named part 0.2, but the camera's next key frame closes segment 0 first.
    const wait = ring.waitForPart(0, 2, 5000)
    ring.addPart(bytes(1), SYNC_PART)
    await expect(wait).resolves.toBe('superseded')
  })

  it('refuses a request more than two segments past the newest', async () => {
    const ring = new LiveHlsRing(OPTIONS)
    ring.addPart(bytes(1), SYNC_PART)
    await expect(ring.waitForPart(3, 0, 1000)).resolves.toBe('too-far')
    // Two ahead is a legitimate wait.
    const wait = ring.waitForPart(2, 0, 100)
    await vi.advanceTimersByTimeAsync(100)
    await expect(wait).resolves.toBe('timeout')
  })

  it('times out, and releases every waiter when the producer ends or the ring is disposed', async () => {
    const ring = new LiveHlsRing(OPTIONS)
    ring.addPart(bytes(1), SYNC_PART)
    const timedOut = ring.waitForPart(0, 5, 300)
    await vi.advanceTimersByTimeAsync(300)
    await expect(timedOut).resolves.toBe('timeout')

    const ended = ring.waitForPart(0, 5, 10_000)
    ring.end('remux-ended')
    await expect(ended).resolves.toBe('ended')
    await expect(ring.waitForPart(0, 7, 10_000)).resolves.toBe('ended')

    const other = new LiveHlsRing(OPTIONS)
    other.addPart(bytes(1), SYNC_PART)
    const pending = other.waitForPart(0, 5, 10_000)
    other.dispose()
    await expect(pending).resolves.toBe('disposed')
  })
})

describe('LiveHlsRing open segment cap', () => {
  it('ends the ring when the in-progress segment would outgrow its cap, and holds nothing past it', async () => {
    const ring = new LiveHlsRing({ ...OPTIONS, maxOpenSegmentBytes: 100 })
    expect(ring.addPart(bytes(60), SYNC_PART)).toEqual({ msn: 0, index: 0 })
    expect(ring.addPart(bytes(60), DELTA_PART)).toBeNull()
    expect(ring.ended).toBe(OPEN_SEGMENT_OVERFLOW)
    expect(ring.retainedBytes).toBe(60)
    await expect(ring.waitForPart(0, 5, 1_000)).resolves.toBe('ended')
    expect(ring.addPart(bytes(1), SYNC_PART)).toBeNull()
  })

  it('counts the cap per segment: a new sync part starts again from zero', () => {
    const ring = new LiveHlsRing({ ...OPTIONS, maxOpenSegmentBytes: 100 })
    ring.addPart(bytes(60), SYNC_PART)
    expect(ring.addPart(bytes(60), SYNC_PART)).toEqual({ msn: 1, index: 0 })
    expect(ring.ended).toBeNull()
    expect(ring.snapshot().map((s) => s.complete)).toEqual([true, false])
  })

  it('remembers the longest complete segment across its eviction', () => {
    const ring = new LiveHlsRing({ ...OPTIONS, maxSegments: 1 })
    ring.addPart(bytes(1), { durationMs: 4000, independent: true })
    for (let i = 0; i < 4; i++) ring.addPart(bytes(1), { durationMs: 1000, independent: true })
    expect(ring.snapshot().some((s) => s.msn === 0)).toBe(false)
    expect(ring.longestSegmentMs).toBe(4000)
  })
})
