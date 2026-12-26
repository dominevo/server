/**
 * Egress diagnostics for one consumer session (planning#1346, step 1).
 * Instrumentation only: it observes the video send path and the receiver's
 * RTCP feedback and writes log lines; it never changes what is sent.
 */

import type { NackDecision, NackSuppressed } from './nack-resend-governor.js'
import type { PliSuppression } from './pli-resend-policy.js'

export const EGRESS_SUMMARY_INTERVAL_MS = 1_000
export const EGRESS_SUMMARY_WINDOW_MS = 15_000

export type EgressLogLine = (message: string, meta: Record<string, unknown>) => void

export interface EgressTimers {
  readonly now: () => number
  readonly setInterval: (fn: () => void, ms: number) => unknown
  readonly clearInterval: (handle: unknown) => void
}

export interface EgressDiagnosticsOptions {
  readonly log: EgressLogLine
  readonly timers: EgressTimers
}

interface EventCounter {
  count: number
  firstAtMs: number | null
  lastAtMs: number | null
}

interface KeyframeAccumulator {
  rtpTs: number
  bytes: number
  packets: number
  firstSendAt: number
  lastSendAt: number
}

function newCounter(): EventCounter {
  return { count: 0, firstAtMs: null, lastAtMs: null }
}

export const defaultEgressTimers: EgressTimers = {
  now: () => Date.now(),
  setInterval: (fn, ms) => {
    const handle = setInterval(fn, ms)
    handle.unref()
    return handle
  },
  clearInterval: (handle) => {
    if (handle instanceof Object && 'unref' in handle) clearInterval(handle as NodeJS.Timeout)
  },
}

/** Running totals of a session's NACK decisions. */
export class NackResendTotals {
  requested = 0
  resent = 0
  suppressed: NackSuppressed = { interval: 0, count: 0, budget: 0, stale: 0, unavailable: 0 }

  add({ requested, granted, suppressed }: NackDecision): void {
    this.requested += requested
    this.resent += granted.length
    this.suppressed = {
      interval: this.suppressed.interval + suppressed.interval,
      count: this.suppressed.count + suppressed.count,
      budget: this.suppressed.budget + suppressed.budget,
      stale: this.suppressed.stale + suppressed.stale,
      unavailable: this.suppressed.unavailable + suppressed.unavailable,
    }
  }
}

export class EgressDiagnostics {
  private readonly log: EgressLogLine
  private readonly timers: EgressTimers
  private firstSendAt: number | null = null
  private keyframeRtpTs: number | null = null
  private keyframe: KeyframeAccumulator | null = null
  private keyframesSent = 0
  private videoPackets = 0
  private videoBytes = 0
  private readonly nack = newCounter()
  private nackPackets = 0
  private readonly nackResends = new NackResendTotals()
  private readonly pli = newCounter()
  private readonly pliSuppressed = new Map<PliSuppression, number>()
  private pliAnsweredLate = 0
  private readonly fir = newCounter()
  private readonly rr = newCounter()
  private maxFractionLost = 0
  private lastFractionLost = 0
  private cumulativeLost = 0
  private timer: unknown = null
  private ticks = 0
  private closed = false

  constructor(options: EgressDiagnosticsOptions) {
    this.log = options.log
    this.timers = options.timers
    this.timer = this.timers.setInterval(() => this.tick(), EGRESS_SUMMARY_INTERVAL_MS)
  }

  /** The next packets carrying this RTP timestamp belong to a keyframe. */
  markKeyframe(rtpTs: number): void {
    this.keyframeRtpTs = rtpTs
  }

  /** One video RTP packet handed to the sender. `bytes` is the payload size. */
  onVideoPacket(rtpTs: number, bytes: number, marker: boolean): void {
    const now = this.timers.now()
    if (this.firstSendAt === null) this.firstSendAt = now
    this.videoPackets += 1
    this.videoBytes += bytes
    if (this.keyframe !== null && this.keyframe.rtpTs !== rtpTs) this.flushKeyframe()
    if (this.keyframeRtpTs === rtpTs) {
      const acc =
        this.keyframe ??
        (this.keyframe = { rtpTs, bytes: 0, packets: 0, firstSendAt: now, lastSendAt: now })
      acc.bytes += bytes
      acc.packets += 1
      acc.lastSendAt = now
      if (marker) this.flushKeyframe()
    }
  }

  onGenericNack(lostPackets: number): void {
    this.bump(this.nack)
    this.nackPackets += lostPackets
  }

  /** What the governor did with that NACK. */
  onNackDecision(decision: NackDecision): void {
    this.nackResends.add(decision)
  }

  onPli(): void {
    this.bump(this.pli)
  }

  /** A PLI that was not answered with a cached keyframe, and why. */
  onPliSuppressed(reason: PliSuppression): void {
    this.pliSuppressed.set(reason, (this.pliSuppressed.get(reason) ?? 0) + 1)
  }

  /** A PLI held back earlier, answered now because no fresh keyframe came. */
  onPliAnsweredLate(): void {
    this.pliAnsweredLate += 1
  }

  onFir(): void {
    this.bump(this.fir)
  }

  onReceiverReport(fractionLost: number, cumulativeLost: number): void {
    this.bump(this.rr)
    this.lastFractionLost = fractionLost
    this.maxFractionLost = Math.max(this.maxFractionLost, fractionLost)
    this.cumulativeLost = cumulativeLost
  }

  /** Final summary; stops the timer. Safe to call twice. */
  close(): void {
    if (this.closed) return
    this.closed = true
    this.stopTimer()
    this.flushKeyframe()
    this.log('egress summary (final)', this.summary())
  }

  private bump(counter: EventCounter): void {
    const at = this.sinceFirstSend()
    counter.count += 1
    if (at !== null && counter.firstAtMs === null) counter.firstAtMs = at
    if (at !== null) counter.lastAtMs = at
  }

  private sinceFirstSend(): number | null {
    return this.firstSendAt === null ? null : this.timers.now() - this.firstSendAt
  }

  private flushKeyframe(): void {
    const acc = this.keyframe
    if (acc === null) return
    this.keyframe = null
    this.keyframeRtpTs = null
    this.keyframesSent += 1
    this.log('egress keyframe sent', {
      bytes: acc.bytes,
      packets: acc.packets,
      sendDurationMs: acc.lastSendAt - acc.firstSendAt,
      rtpTs: acc.rtpTs,
      sinceFirstSendMs: acc.firstSendAt - (this.firstSendAt ?? acc.firstSendAt),
    })
  }

  private tick(): void {
    this.ticks += 1
    this.log('egress summary', this.summary())
    if (this.ticks * EGRESS_SUMMARY_INTERVAL_MS >= EGRESS_SUMMARY_WINDOW_MS) this.stopTimer()
  }

  private stopTimer(): void {
    if (this.timer === null) return
    this.timers.clearInterval(this.timer)
    this.timer = null
  }

  private summary(): Record<string, unknown> {
    return {
      sinceFirstSendMs: this.sinceFirstSend(),
      videoPackets: this.videoPackets,
      videoBytes: this.videoBytes,
      keyframesSent: this.keyframesSent,
      nack: {
        ...this.nack,
        lostPackets: this.nackPackets,
        resent: this.nackResends.resent,
        suppressed: this.nackResends.suppressed,
      },
      pli: {
        ...this.pli,
        suppressed: Object.fromEntries(this.pliSuppressed),
        answeredLate: this.pliAnsweredLate,
      },
      fir: { ...this.fir },
      rr: {
        ...this.rr,
        lastFractionLost: this.lastFractionLost,
        maxFractionLost: this.maxFractionLost,
        cumulativeLost: this.cumulativeLost,
      },
    }
  }
}

/** The `a=rtcp-fb` lines of the video m-section(s) of an SDP, verbatim. */
export function videoRtcpFbLines(sdp: string): string[] {
  const out: string[] = []
  let inVideo = false
  for (const raw of sdp.split(/\r?\n/)) {
    if (raw.startsWith('m=')) inVideo = raw.startsWith('m=video')
    else if (inVideo && raw.startsWith('a=rtcp-fb')) out.push(raw)
  }
  return out
}

const H264_IDR = 5

/** True when the access unit carries an IDR (H.264 type 5, H.265 types 16-21). */
export function nalsContainKeyframe(nals: readonly Buffer[], codec: 'H264' | 'H265'): boolean {
  return nals.some((n) => {
    const head = n[0]
    if (head === undefined) return false
    if (codec === 'H264') return (head & 0x1f) === H264_IDR
    const type = (head & 0x7e) >> 1
    return type >= 16 && type <= 21
  })
}
