import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type InboundVideoCounters,
  LAND_FIRST_DECODE_TIMEOUT_MS,
  LAND_POLL_MS,
  type LandFirstDecode,
  LandPoll,
  LandWatch,
  isLandMessage,
  recoveryDeltas,
} from '../playback-stats'

const counters = (over: Partial<InboundVideoCounters>): InboundVideoCounters => ({
  framesReceived: 0,
  framesDecoded: 0,
  framesDropped: 0,
  keyFramesDecoded: 0,
  pliCount: 0,
  nackCount: 0,
  firCount: 0,
  packetsLost: 0,
  jitterBufferDelay: 0,
  jitterBufferEmittedCount: 0,
  ...over,
})

describe('recoveryDeltas', () => {
  it('reports each loss-recovery counter as a per-window delta', () => {
    const d = recoveryDeltas(
      counters({ keyFramesDecoded: 2, pliCount: 1, nackCount: 5, firCount: 0, packetsLost: 3 }),
      counters({ keyFramesDecoded: 3, pliCount: 4, nackCount: 9, firCount: 2, packetsLost: 10 }),
    )
    expect(d).toMatchObject({
      dKeyFramesDecoded: 1,
      dPli: 3,
      dNack: 4,
      dFir: 2,
      dPacketsLost: 7,
    })
  })

  it('windows the jitter-buffer delay instead of averaging since the start', () => {
    const d = recoveryDeltas(
      counters({ jitterBufferDelay: 10, jitterBufferEmittedCount: 100 }),
      counters({ jitterBufferDelay: 12, jitterBufferEmittedCount: 120 }),
    )
    // 2 s of delay over 20 emitted frames = 100 ms this window.
    expect(d.windowJitterMs).toBe(100)
    expect(
      recoveryDeltas(
        counters({ jitterBufferEmittedCount: 5 }),
        counters({ jitterBufferEmittedCount: 5 }),
      ).windowJitterMs,
    ).toBe(0)
  })
})

describe('isLandMessage', () => {
  it('recognises the server playing/paused state and nothing else', () => {
    expect(isLandMessage('{"t":"state","state":"playing"}')).toBe(true)
    expect(isLandMessage('{"t":"state","state":"paused"}')).toBe(true)
    expect(isLandMessage('{"t":"state","state":"gap"}')).toBe(false)
    expect(isLandMessage('{"t":"pos","epochMs":1}')).toBe(false)
    expect(isLandMessage('not json')).toBe(false)
    expect(isLandMessage(new ArrayBuffer(2))).toBe(false)
  })
})

describe('LandWatch', () => {
  it('measures the time from the land to the first poll where framesDecoded advances', () => {
    const w = new LandWatch()
    w.mark(1_000, 50)
    expect(w.observe(1_500, 50, 3, 30_000)).toBeNull()
    expect(w.observe(6_200, 50, 3, 30_000)).toBeNull()
    expect(w.observe(7_000, 51, 4, 30_000)).toEqual({
      msToFirstDecode: 6_000,
      keyFramesDecoded: 4,
      timedOut: false,
    })
    // Answers once per land.
    expect(w.observe(8_000, 90, 5, 30_000)).toBeNull()
    expect(w.active).toBe(false)
  })

  it('reports a timeout when nothing decodes', () => {
    const w = new LandWatch()
    w.mark(0, 10)
    expect(w.observe(30_000, 10, 1, 30_000)).toEqual({
      msToFirstDecode: null,
      keyFramesDecoded: 1,
      timedOut: true,
    })
  })
})

describe('LandPoll', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  /** A poll whose reads answer when the test says so. */
  function pending() {
    const answers: ((value: InboundVideoCounters | null) => void)[] = []
    const reports: LandFirstDecode[] = []
    const poll = new LandPoll(
      () => new Promise((resolve) => answers.push(resolve)),
      (done) => reports.push(done),
    )
    const answer = async (index: number, value: InboundVideoCounters | null): Promise<void> => {
      answers[index]?.(value)
      await vi.advanceTimersByTimeAsync(0)
    }
    return { poll, answers, reports, answer }
  }

  it('starts no timer when it was stopped while the first read was pending', async () => {
    const { poll, answer } = pending()
    void poll.land()
    poll.stop()
    await answer(0, counters({ framesDecoded: 5 }))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps one timer after two quick lands, and stop clears it', async () => {
    const { poll, answer } = pending()
    void poll.land()
    void poll.land()
    await answer(0, counters({}))
    await answer(1, counters({}))
    expect(vi.getTimerCount()).toBe(1)
    poll.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reports the first decoded frame once and stops', async () => {
    const reports: LandFirstDecode[] = []
    let decoded = 10
    const poll = new LandPoll(
      async () => counters({ framesDecoded: decoded, keyFramesDecoded: 2 }),
      (done) => reports.push(done),
    )
    await poll.land()
    await vi.advanceTimersByTimeAsync(LAND_POLL_MS)
    decoded = 11
    await vi.advanceTimersByTimeAsync(LAND_POLL_MS * 4)
    expect(reports).toEqual([
      { msToFirstDecode: LAND_POLL_MS * 2, keyFramesDecoded: 2, timedOut: false },
    ])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reports nothing from a read that answers after stop', async () => {
    const { poll, answers, reports, answer } = pending()
    void poll.land()
    await answer(0, counters({}))
    await vi.advanceTimersByTimeAsync(LAND_POLL_MS)
    expect(answers).toHaveLength(2)
    poll.stop()
    await answer(1, counters({ framesDecoded: 1 }))
    expect(reports).toEqual([])
  })

  it('gives up without a report when there is no peer to read', async () => {
    const reports: LandFirstDecode[] = []
    const poll = new LandPoll(
      async () => null,
      (done) => reports.push(done),
    )
    await poll.land()
    await vi.advanceTimersByTimeAsync(LAND_FIRST_DECODE_TIMEOUT_MS + LAND_POLL_MS)
    expect(vi.getTimerCount()).toBe(0)
    expect(reports).toEqual([])
  })
})
