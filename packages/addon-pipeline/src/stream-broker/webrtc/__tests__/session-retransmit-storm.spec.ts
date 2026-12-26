import { RtpHeader, RtpPacket } from 'werift'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  makeRealSenderSession,
  type RealSenderSession,
  type WirePacket,
} from './session-real-sender-fixture'

/**
 * The frozen session of planning#1346, replayed on the real session and the real
 * library sender: 25 fps, one ~110-packet keyframe a second, a receiver that
 * asks ten times a second for everything it still misses.
 */
const FRAME_MS = 40
const NACK_MS = 100
const LISTED_PER_NACK = 500

type NackPlan = (wire: readonly WirePacket[], elapsedMs: number) => readonly number[]

function play(s: RealSenderSession, seconds: number, plan: NackPlan): void {
  for (let ms = 0; ms < seconds * 1_000; ms += 5) {
    if (ms % FRAME_MS === 0) s.frame(ms % 1_000 === 0)
    if (ms % NACK_MS === 0) {
      const lost = plan(s.wire, ms)
      if (lost.length > 0) s.nack(lost)
    }
    vi.advanceTimersByTime(5)
  }
}

const live = (wire: readonly WirePacket[]): WirePacket[] => wire.filter((p) => !p.resend)
const resends = (wire: readonly WirePacket[]): WirePacket[] => wire.filter((p) => p.resend)

function resendsPerSeq(wire: readonly WirePacket[]): Map<number, number[]> {
  const out = new Map<number, number[]>()
  for (const p of resends(wire)) out.set(p.seq, [...(out.get(p.seq) ?? []), p.at])
  return out
}

/** Everything of the last ~second, over and over: the receiver gets almost nothing. */
const collapse: NackPlan = (wire, elapsed) =>
  elapsed < 1_000
    ? []
    : live(wire)
        .slice(-LISTED_PER_NACK)
        .map((p) => p.seq)

describe('NACK re-sends on the real sender (planning#1346)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('a collapsing receiver gets a bounded share of the live rate, not everything it lists', () => {
    const s = makeRealSenderSession('alexa')
    let asked = 0
    play(s, 10, (wire, ms) => {
      const lost = collapse(wire, ms)
      asked += lost.length
      return lost
    })
    const sent = live(s.wire).length
    expect(asked).toBeGreaterThan(29_000)
    expect(sent).toBeGreaterThan(3_000)
    expect(resends(s.wire).length).toBeGreaterThan(0)
    expect(resends(s.wire).length).toBeLessThanOrEqual(150 + sent * 0.25)
    for (const times of resendsPerSeq(s.wire).values()) expect(times.length).toBeLessThanOrEqual(4)
  })

  it('a healthy session is served in full, a keyframe hole included', () => {
    const s = makeRealSenderSession('alexa')
    const asked: number[] = []
    let from = 0
    play(s, 39, (wire, ms) => {
      const fresh = live(wire).slice(from)
      from += fresh.length
      // 5 % loss, plus sixty packets of one keyframe at 20 s.
      const lost = fresh.filter((p, i) => p.seq % 20 === 0 || (ms === 20_100 && i < 60))
      asked.push(...lost.map((p) => p.seq))
      return lost.map((p) => p.seq)
    })
    expect(asked.length).toBeGreaterThan(563)
    expect(resends(s.wire).map((p) => p.seq)).toEqual(asked)
  })

  it('every consumer: no packet twice within 90 ms, and at most four times', () => {
    const s = makeRealSenderSession('webrtc-browser')
    s.frame(false)
    const seq = s.wire[0]!.seq
    for (let ms = 0; ms < 2_000; ms += 10) {
      s.nack([seq])
      vi.advanceTimersByTime(10)
    }
    const times = resendsPerSeq(s.wire).get(seq) ?? []
    expect(times).toHaveLength(4)
    times.slice(1).forEach((at, i) => expect(at - times[i]!).toBeGreaterThanOrEqual(90))
  })

  it('a browser is never held to the budget: a long outage is served whole', () => {
    const s = makeRealSenderSession('webrtc-browser')
    for (let i = 0; i < 25; i++) {
      s.frame(i === 0)
      vi.advanceTimersByTime(FRAME_MS)
    }
    const all = live(s.wire).map((p) => p.seq)
    expect(all.length).toBeGreaterThan(350)
    s.nack(all)
    expect(resends(s.wire).map((p) => p.seq)).toEqual(all)
  })

  it('names what was asked, re-sent and refused, on the device', () => {
    const s = makeRealSenderSession('alexa')
    play(s, 3, collapse)
    Reflect.get(s.session, 'egressDiag').close()
    const summary = s.logs.find((l) => l.message === 'egress summary (final)')
    expect(summary?.tags).toEqual({ deviceId: 615 })
    const nack = summary?.meta['nack']
    expect(nack).toMatchObject({ resent: resends(s.wire).length })
    const suppressed = Reflect.get(Object(nack), 'suppressed')
    for (const cause of ['budget', 'stale']) {
      expect(suppressed[cause], cause).toBeGreaterThan(0)
    }
  })

  it('a non-Alexa session that refuses re-sends says so on the device', () => {
    const s = makeRealSenderSession('webrtc-browser')
    s.frame(false)
    s.nack([s.wire[0]!.seq])
    s.nack([s.wire[0]!.seq])
    const line = s.logs.find((l) => l.message === 'webrtc NACK re-sends limited')
    expect(line?.tags).toEqual({ deviceId: 615 })
    expect(line?.meta).toMatchObject({
      consumerKind: 'webrtc-browser',
      requested: 2,
      resent: 1,
      suppressed: { interval: 1 },
    })
  })
})

describe('what the governor is told (planning#1346)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function forward(s: RealSenderSession, from: number, count: number): number[] {
    const before = s.wire.length
    for (let i = 0; i < count; i++) {
      const header = new RtpHeader({ payloadType: 96, sequenceNumber: from + i, timestamp: i * 90 })
      const payload = Buffer.concat([Buffer.from([0x41]), Buffer.alloc(200, 7)])
      s.session.forwardSourceRtpVideo(new RtpPacket(header, payload).serialize())
    }
    return s.wire.slice(before).map((p) => p.seq)
  }

  it('source RTP refills the budget like any other live packet', () => {
    const s = makeRealSenderSession('alexa')
    const first = forward(s, 1_000, 400)
    expect(first).toHaveLength(400)
    s.nack(first)
    expect(resends(s.wire)).toHaveLength(150)
    const more = forward(s, 1_400, 40)
    s.nack(more)
    expect(resends(s.wire)).toHaveLength(160)
  })

  it('a rebase empties the history: nothing is granted, counted or charged', () => {
    const s = makeRealSenderSession('alexa')
    for (let i = 0; i < 25; i++) s.frame(false)
    const old = live(s.wire)
      .slice(-150)
      .map((p) => p.seq)
    s.session.setLiveFeedGate(true)
    s.session.setLiveFeedGate(false)
    s.frame(false) // the rebase happens on the next packet
    s.nack(old)
    expect(resends(s.wire)).toHaveLength(0)
    expect(Reflect.get(s.session, 'nackTotals')).toMatchObject({
      resent: 0,
      suppressed: { unavailable: 150 },
    })
    // The budget is whole: packets of the new stretch are served in full.
    for (let i = 0; i < 12; i++) s.frame(false)
    const fresh = live(s.wire)
      .slice(-150)
      .map((p) => p.seq)
    s.nack(fresh)
    expect(resends(s.wire).map((p) => p.seq)).toEqual(fresh)
  })

  it('says so when the library has no handler to limit', () => {
    const s = makeRealSenderSession('webrtc-browser', {
      prepareSender: (sender) => Reflect.set(sender, 'handleRtcpPacket', undefined),
    })
    const line = s.logs.find((l) => l.message.startsWith('NACK re-sends are NOT limited'))
    expect(line?.tags).toEqual({ deviceId: 615 })
    const ok = makeRealSenderSession('webrtc-browser')
    expect(ok.logs.some((l) => l.message.startsWith('NACK re-sends are NOT limited'))).toBe(false)
  })
})

describe('live keyframe pacing (planning#1346)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('spreads a live keyframe, keeps the order, and never lets the delay build up', () => {
    const s = makeRealSenderSession('alexa')
    const dispatched: Array<{ rtpTs: number; at: number }> = []
    for (let i = 0; i < 25 * 10; i++) {
      dispatched.push({ rtpTs: (Date.now() * 90) >>> 0, at: Date.now() })
      s.frame(i % 25 === 0)
      vi.advanceTimersByTime(FRAME_MS)
    }
    vi.advanceTimersByTime(500)
    // Contiguous numbers, and access units in dispatch order.
    s.wire.slice(1).forEach((p, i) => expect(p.seq).toBe((s.wire[i]!.seq + 1) & 0xffff))
    const order = [...new Set(s.wire.map((p) => p.rtpTs))]
    expect(order).toHaveLength(dispatched.length)
    const offset = order[0]! - dispatched[0]!.rtpTs
    expect(order.map((ts) => (ts - offset) >>> 0)).toEqual(dispatched.map((d) => d.rtpTs))

    const delays = order.map((ts, i) => {
      const last = s.wire.filter((p) => p.rtpTs === ts).at(-1)!
      return last.at - dispatched[i]!.at
    })
    const keyframes = delays.filter((_, i) => i % 25 === 0)
    for (const d of keyframes) {
      expect(d).toBeGreaterThanOrEqual(80)
      expect(d).toBeLessThanOrEqual(120)
    }
    expect(Math.max(...delays)).toBeLessThanOrEqual(120)
    // Back to no delay well before the next keyframe, every second.
    delays.forEach((d, i) => {
      if (i % 25 >= 4) expect(d).toBe(0)
    })
    // No single instant carries a whole keyframe.
    const perTick = new Map<number, number>()
    for (const p of s.wire) perTick.set(p.at, (perTick.get(p.at) ?? 0) + 1)
    expect(Math.max(...perTick.values())).toBeLessThan(50)
  })

  it('audio does not wait for a paced keyframe', () => {
    const s = makeRealSenderSession('alexa')
    s.frame(true)
    vi.advanceTimersByTime(10)
    s.writeAudio()
    expect(s.audio.at(-1)?.at).toBe(Date.now())
    // The keyframe it overtook is still draining.
    expect(s.wire.some((p) => p.marker)).toBe(false)
  })

  it('a stalled drain is cut without losing one packet of the live keyframe', () => {
    const s = makeRealSenderSession('alexa')
    s.frame(true)
    vi.setSystemTime(Date.now() + 40)
    s.frame(false)
    // Event loop stalled: the clock moves, the drain does not.
    vi.setSystemTime(Date.now() + 400)
    s.frame(false)
    const total = s.wire.length
    s.wire.slice(1).forEach((p, i) => expect(p.seq).toBe((s.wire[i]!.seq + 1) & 0xffff))
    expect(new Set(s.wire.map((p) => p.rtpTs)).size).toBe(3)
    expect(s.wire.filter((p) => p.marker)).toHaveLength(3)
    vi.advanceTimersByTime(1_000)
    expect(s.wire).toHaveLength(total)
  })

  it('a fresh keyframe cuts a cached re-send still draining', () => {
    const s = makeRealSenderSession('alexa')
    s.cacheKeyframe()
    s.pli()
    vi.advanceTimersByTime(20)
    const cached = s.wire.length
    s.frame(true)
    vi.advanceTimersByTime(500)
    expect(s.wire.length - cached).toBeLessThan(120)
    expect(s.wire.filter((p) => p.rtpTs === s.wire[0]!.rtpTs)).toHaveLength(cached)
  })

  it.each([
    ['close', 'close', (s: RealSenderSession) => void s.session.close()],
    [
      'a source switch',
      'source-switched',
      (s: RealSenderSession) =>
        s.session.switchLiveSource({ rtpBootstrap: () => [], parameterSets: null, reason: 'test' }),
    ],
    [
      'recorded playback taking the track',
      'recorded-gate',
      (s: RealSenderSession) => s.session.setLiveFeedGate(true),
    ],
  ])('%s stops a live keyframe still draining, and what waited behind it', (_n, reason, act) => {
    const s = makeRealSenderSession('alexa')
    s.frame(true)
    vi.advanceTimersByTime(20)
    s.frame(false)
    const before = s.wire.length
    act(s)
    vi.advanceTimersByTime(1_000)
    expect(s.wire).toHaveLength(before)
    const line = s.logs.find((l) => l.message === 'Live keyframe pacing aborted')
    expect(line?.tags).toEqual({ deviceId: 615 })
    expect(line?.meta).toMatchObject({ reason, flushedLive: 0 })
    expect(Number(line?.meta['droppedLive'])).toBeGreaterThan(0)
  })

  it('other consumers still get a keyframe in one go', () => {
    const s = makeRealSenderSession('webrtc-browser')
    s.frame(true)
    expect(s.wire.length).toBeGreaterThan(100)
    expect(s.wire.at(-1)?.marker).toBe(true)
  })
})

describe('PLI answers on an Alexa session (planning#1346)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const answers = (s: RealSenderSession): number =>
    s.logs.filter((l) => l.message === 'PLI received — re-sending cached keyframe').length

  /** One keyframe a second for `seconds`, then `ms` into the next second. */
  function run(s: RealSenderSession, seconds: number, ms: number): void {
    for (let i = 0; i < seconds; i++) {
      s.frame(true)
      vi.advanceTimersByTime(1_000)
    }
    s.frame(true)
    vi.advanceTimersByTime(ms)
  }

  it('answers the first PLI of a healthy session at once, wherever it falls', () => {
    for (const ms of [150, 500, 900]) {
      const s = makeRealSenderSession('alexa')
      run(s, 2, ms)
      const before = s.wire.length
      s.pli()
      expect(answers(s), `${ms} ms after a keyframe`).toBe(1)
      expect(s.wire.length).toBeGreaterThan(before)
    }
  })

  it('later PLIs wait for a keyframe that just left or is about to', () => {
    const s = makeRealSenderSession('alexa')
    run(s, 1, 500)
    s.pli()
    vi.advanceTimersByTime(500)
    s.frame(true)
    vi.advanceTimersByTime(200) // drained ~100 ms ago
    s.pli()
    expect(answers(s)).toBe(1)
    vi.advanceTimersByTime(300) // its window is over and no fresh keyframe came
    expect(answers(s)).toBe(2)
    vi.advanceTimersByTime(500)
    s.frame(true)
    vi.advanceTimersByTime(900) // next one due in 200 ms
    s.pli()
    expect(answers(s)).toBe(2)
    Reflect.get(s.session, 'egressDiag').close()
    const summary = s.logs.find((l) => l.message === 'egress summary (final)')
    expect(summary?.meta['pli']).toMatchObject({
      count: 3,
      suppressed: { 'keyframe-just-sent': 1, 'keyframe-due': 1 },
      answeredLate: 1,
    })
  })

  it('a PLI during a draining keyframe is answered once its window is over', () => {
    const s = makeRealSenderSession('alexa')
    s.frame(true)
    vi.advanceTimersByTime(20)
    for (let i = 0; i < 5; i++) s.pli() // one pending request at most
    vi.advanceTimersByTime(300)
    expect(answers(s)).toBe(0) // the drain ends at ~100 ms, the window 250 ms later
    vi.advanceTimersByTime(80)
    expect(answers(s)).toBe(1)
    const line = s.logs.find((l) => l.message === 'PLI received — re-sending cached keyframe')
    expect(Number(line?.meta['deferredMs'])).toBeGreaterThanOrEqual(300)
    vi.advanceTimersByTime(5_000)
    expect(answers(s)).toBe(1)
  })

  it('a fresh keyframe answers the pending request', () => {
    const s = makeRealSenderSession('alexa')
    s.frame(true)
    vi.advanceTimersByTime(20)
    s.pli()
    vi.advanceTimersByTime(200)
    s.frame(true)
    vi.advanceTimersByTime(5_000)
    expect(answers(s)).toBe(0)
  })

  it('a due keyframe that never comes does not leave the request unanswered', () => {
    const s = makeRealSenderSession('alexa')
    run(s, 2, 400)
    s.pli()
    vi.advanceTimersByTime(500) // 900 ms after the last keyframe: next one due
    s.pli()
    expect(answers(s)).toBe(1)
    vi.advanceTimersByTime(400)
    expect(answers(s)).toBe(2)
  })

  it.each([
    ['close', (s: RealSenderSession) => void s.session.close()],
    ['recorded playback', (s: RealSenderSession) => s.session.setLiveFeedGate(true)],
    [
      // The closed gate refuses the answer by itself; only the cancel stops a
      // request from before the recording once live is back.
      'recorded playback that is over within the window',
      (s: RealSenderSession) => {
        s.session.setLiveFeedGate(true)
        s.session.setLiveFeedGate(false)
      },
    ],
  ])('%s cancels the pending request', (_name, act) => {
    const s = makeRealSenderSession('alexa')
    s.frame(true)
    vi.advanceTimersByTime(150)
    Reflect.get(s.session, 'pliPolicy').onResend()
    vi.advanceTimersByTime(500)
    s.frame(true)
    vi.advanceTimersByTime(150)
    s.pli()
    act(s)
    const before = s.wire.length
    vi.advanceTimersByTime(5_000)
    expect(answers(s)).toBe(0)
    expect(s.wire).toHaveLength(before)
  })

  it('backs off while the reports show high loss, and recovers when they do not', () => {
    const s = makeRealSenderSession('alexa')
    s.cacheKeyframe()
    for (let ms = 0; ms < 10_000; ms += 120) {
      if (ms % 960 === 0) s.receiverReport(245)
      s.pli()
      vi.advanceTimersByTime(120)
    }
    // Every 500 ms it would be about 20.
    expect(answers(s)).toBeGreaterThan(1)
    expect(answers(s)).toBeLessThanOrEqual(5)
    s.receiverReport(2)
    const before = answers(s)
    vi.advanceTimersByTime(500)
    s.pli()
    expect(answers(s)).toBe(before + 1)
  })

  it('other consumers keep the plain 500 ms cooldown, under loss too', () => {
    const s = makeRealSenderSession('webrtc-browser')
    s.cacheKeyframe()
    s.receiverReport(245)
    for (let i = 0; i < 4; i++) {
      s.pli()
      vi.advanceTimersByTime(500)
    }
    expect(answers(s)).toBe(4)
  })
})
