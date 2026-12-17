import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdaptiveSession } from '../session'
import { makeSession } from './session-pli-fixture'

/**
 * `sendVideoItem` needs a loaded werift (private module state, not loadable
 * under vitest), so it is replaced by a recorder; sequence numbers are taken
 * INSIDE it at send time, so contiguity follows from the wire ORDER asserted
 * here. Everything upstream (packetizing, the paced replay, the live hold
 * queue, the bound, the aborts) is the real code.
 */
interface Sent {
  readonly at: number
  readonly rtpTs: number
  readonly marker: boolean
  readonly len: number
}

const LIVE_TS = 9999

function wire(session: AdaptiveSession): Sent[] {
  const sent: Sent[] = []
  Reflect.set(
    session,
    'sendVideoItem',
    (item: { rtpTs: number; marker: boolean; payload: Buffer }) => {
      sent.push({
        at: Date.now(),
        rtpTs: item.rtpTs,
        marker: item.marker,
        len: item.payload.length,
      })
      return true
    },
  )
  return sent
}

function pli(session: AdaptiveSession): void {
  Reflect.apply(Reflect.get(session, 'handlePli'), session, [])
}

/** A small live access unit: one single-NAL packet. */
function live(session: AdaptiveSession, rtpTs = LIVE_TS): void {
  Reflect.apply(Reflect.get(session, 'dispatchVideoNals'), session, [
    [Buffer.from([0x41, 1, 2, 3])],
    rtpTs,
    'H264',
  ])
}

describe('AnnexB keyframe re-send on PLI (planning#1322)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('logs the re-send with deviceId, bytes, packet count and mode', () => {
    const { session, logs } = makeSession()
    wire(session)
    pli(session)
    const line = logs.find((l) => l.message === 'PLI received — re-sending cached keyframe')
    expect(line?.tags).toEqual({ deviceId: 615 })
    expect(line?.meta).toMatchObject({ mode: 'paced', resendsTotal: 1 })
    expect(Number(line?.meta['packets'])).toBeGreaterThan(100)
    expect(Number(line?.meta['totalBytes'])).toBeGreaterThan(130_000)
  })

  it('spreads the keyframe over about 100 ms, not one burst and not seconds', () => {
    const { session } = makeSession()
    const sent = wire(session)
    pli(session)
    const first = sent.length
    expect(first).toBeGreaterThan(0)
    expect(first).toBeLessThan(20)
    vi.advanceTimersByTime(130)
    expect(sent.length).toBeGreaterThan(110)
    const span = Math.max(...sent.map((s) => s.at)) - Math.min(...sent.map((s) => s.at))
    expect(span).toBeGreaterThanOrEqual(80)
    expect(span).toBeLessThanOrEqual(120)
  })

  it('a second PLI during the in-flight paced re-send starts no second one', () => {
    const { session } = makeSession()
    const sent = wire(session)
    pli(session)
    vi.advanceTimersByTime(10)
    Reflect.set(session, 'lastPliResendAt', 0)
    const before = sent.length
    pli(session)
    expect(sent.length).toBe(before)
    vi.advanceTimersByTime(2_000)
    expect(sent.length).toBeLessThan(130)
  })

  it('holds live packets behind the keyframe and flushes them in order right after the last chunk', () => {
    const { session, logs } = makeSession()
    const sent = wire(session)
    pli(session)
    const keyframeLen = Number(
      logs.find((l) => l.message === 'PLI received — re-sending cached keyframe')?.meta['packets'],
    )
    // Live feed (~300 pps) keeps arriving while the keyframe drains.
    for (let t = 0; t < 50; t += 10) {
      vi.advanceTimersByTime(10)
      live(session, LIVE_TS + t)
    }
    // Nothing live has jumped the queue while the keyframe is still draining.
    expect(sent.filter((s) => s.rtpTs !== 1234).length).toBe(0)
    vi.advanceTimersByTime(60)
    const keyframe = sent.filter((s) => s.rtpTs === 1234)
    const liveSent = sent.filter((s) => s.rtpTs !== 1234)
    expect(keyframe.length).toBe(keyframeLen)
    expect(liveSent.map((s) => s.rtpTs)).toEqual([...Array(5)].map((_, i) => LIVE_TS + i * 10))
    // wire order: the whole keyframe first, then the live packets in arrival order
    const lastKeyframeIdx = sent.map((s) => s.rtpTs).lastIndexOf(1234)
    expect(sent.slice(0, lastKeyframeIdx + 1).every((s) => s.rtpTs === 1234)).toBe(true)
    // the queue is drained: a new live packet goes straight out
    live(session, 5)
    expect(sent[sent.length - 1]?.rtpTs).toBe(5)
    const done = logs.find((l) => l.message === 'PLI keyframe re-send drained')
    expect(done?.tags).toEqual({ deviceId: 615 })
    expect(done?.meta).toMatchObject({ heldLive: 5, flushedLive: 5, droppedLive: 0 })
  })

  it('cuts the re-send and flushes the queue in order when the queue outgrows 2 keyframes', () => {
    const { session, logs } = makeSession()
    const sent = wire(session)
    pli(session)
    const keyframeLen = Number(
      logs.find((l) => l.message === 'PLI received — re-sending cached keyframe')?.meta['packets'],
    )
    // A live burst that does not fit the bound, all in the same instant.
    for (let i = 0; i < keyframeLen * 2 + 1; i++) live(session, 100 + i)
    const aborted = logs.find((l) => l.message === 'PLI keyframe re-send aborted')
    expect(aborted?.tags).toEqual({ deviceId: 615 })
    expect(aborted?.meta).toMatchObject({ reason: 'queue-full', droppedLive: 0 })
    const liveTs = sent.filter((s) => s.rtpTs !== 1234).map((s) => s.rtpTs)
    expect(liveTs).toEqual([...Array(keyframeLen * 2 + 1)].map((_, i) => 100 + i))
    // the remaining keyframe is gone and nothing drains later
    const total = sent.length
    vi.advanceTimersByTime(1_000)
    expect(sent.length).toBe(total)
  })

  it('cuts the re-send when the oldest held live packet is older than 300 ms', () => {
    const { session, logs } = makeSession()
    wire(session)
    pli(session)
    live(session, 100)
    // the timer wheel is stalled (event loop busy): the clock moves, the replay does not
    vi.setSystemTime(Date.now() + 400)
    live(session, 101)
    expect(logs.find((l) => l.message === 'PLI keyframe re-send aborted')?.meta).toMatchObject({
      reason: 'queue-stale',
    })
  })

  it.each([
    ['close', 'close'],
    ['source restart', 'onSourceRestarted'],
    ['repacketizer reset', 'resetRepacketizer'],
  ])('%s drops the held live packets and logs the abort', (_name, method) => {
    const { session, logs } = makeSession()
    const sent = wire(session)
    pli(session)
    live(session, 100)
    live(session, 101)
    const before = sent.length
    if (method === 'close')
      Reflect.apply(Reflect.get(session, 'abortKeyframeResend'), session, ['close', false])
    else Reflect.apply(Reflect.get(session, method), session, ['test'])
    const aborted = logs.find((l) => l.message === 'PLI keyframe re-send aborted')
    expect(aborted?.tags).toEqual({ deviceId: 615 })
    expect(aborted?.meta).toMatchObject({ heldLive: 2, flushedLive: 0, droppedLive: 2 })
    vi.advanceTimersByTime(1_000)
    expect(sent.length).toBe(before)
  })
})
