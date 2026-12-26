import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  EgressDiagnostics,
  nalsContainKeyframe,
  videoRtcpFbLines,
  type EgressTimers,
} from '../egress-diagnostics'

interface Line {
  message: string
  meta: Record<string, unknown>
}

function make() {
  let t = 10_000
  const timers: EgressTimers = {
    now: () => t,
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
  }
  const lines: Line[] = []
  const diag = new EgressDiagnostics({
    timers,
    log: (message, meta) => lines.push({ message, meta }),
  })
  return {
    diag,
    lines,
    advance: (ms: number) => {
      t += ms
      vi.advanceTimersByTime(ms)
    },
    setNow: (v: number) => {
      t = v
    },
  }
}

describe('EgressDiagnostics (planning#1346)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('logs one keyframe line with bytes, packets, duration, rtpTs and offset', () => {
    const { diag, lines, advance } = make()
    advance(500)
    diag.onVideoPacket(1, 100, true) // first send, a delta frame
    advance(400)
    diag.markKeyframe(9000)
    diag.onVideoPacket(9000, 1000, false)
    advance(10)
    diag.onVideoPacket(9000, 1000, false)
    advance(15)
    diag.onVideoPacket(9000, 500, true)
    const kf = lines.filter((l) => l.message === 'egress keyframe sent')
    expect(kf).toHaveLength(1)
    expect(kf[0]?.meta).toEqual({
      bytes: 2500,
      packets: 3,
      sendDurationMs: 25,
      rtpTs: 9000,
      sinceFirstSendMs: 400,
    })
    diag.close()
  })

  it('summarises every second for 15 s then stops, with relative event times', () => {
    const { diag, lines, advance } = make()
    diag.onGenericNack(2) // before first send: no relative time
    diag.onVideoPacket(1, 100, true)
    advance(2_500)
    diag.onGenericNack(3)
    diag.onNackDecision({
      requested: 5,
      granted: [1, 2],
      suppressed: { interval: 1, count: 0, budget: 2, stale: 0, unavailable: 0 },
    })
    diag.onPliSuppressed('keyframe-due')
    diag.onPli()
    diag.onFir()
    diag.onReceiverReport(26, 7)
    advance(20_000)
    const sums = lines.filter((l) => l.message === 'egress summary')
    expect(sums).toHaveLength(15)
    const last = sums[14]?.meta
    expect(last?.['nack']).toEqual({
      count: 2,
      firstAtMs: 2500,
      lastAtMs: 2500,
      lostPackets: 5,
      resent: 2,
      suppressed: { interval: 1, count: 0, budget: 2, stale: 0, unavailable: 0 },
    })
    expect(last?.['pli']).toMatchObject({
      count: 1,
      firstAtMs: 2500,
      suppressed: { 'keyframe-due': 1 },
    })
    expect(last?.['fir']).toMatchObject({ count: 1 })
    expect(last?.['rr']).toMatchObject({ count: 1, maxFractionLost: 26, cumulativeLost: 7 })
    diag.close()
    expect(lines.at(-1)?.message).toBe('egress summary (final)')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves no timer running after close, even inside the window', () => {
    const { diag, advance, lines } = make()
    advance(3_000)
    diag.close()
    diag.close()
    expect(vi.getTimerCount()).toBe(0)
    expect(lines.filter((l) => l.message === 'egress summary (final)')).toHaveLength(1)
  })

  it('reads rtcp-fb lines of video only, and detects IDR NALs', () => {
    const sdp =
      'm=audio 9 X\r\na=rtcp-fb:111 nack\r\nm=video 9 X\r\na=rtcp-fb:96 nack pli\r\na=rtcp-fb:96 goog-remb\r\n'
    expect(videoRtcpFbLines(sdp)).toEqual(['a=rtcp-fb:96 nack pli', 'a=rtcp-fb:96 goog-remb'])
    expect(nalsContainKeyframe([Buffer.from([0x67]), Buffer.from([0x65])], 'H264')).toBe(true)
    expect(nalsContainKeyframe([Buffer.from([0x41])], 'H264')).toBe(false)
    expect(nalsContainKeyframe([Buffer.from([0x26])], 'H265')).toBe(true)
  })
})
