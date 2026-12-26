/**
 * When a PLI from a consumer that gets a keyframe every second is worth a cached
 * keyframe (planning#1346). Each answer is ~120 KB on a path that may already be
 * congested, and the live encoder sends the same thing a moment later.
 */

/** Minimum interval between two answers. */
export const PLI_COOLDOWN_MS = 500
/** A keyframe that left this recently may not have reached the decoder that asked. */
export const PLI_KEYFRAME_JUST_SENT_MS = 250
/** A live keyframe expected this soon is the answer. */
export const PLI_KEYFRAME_DUE_MS = 250
/** How late the expected keyframe may be before it is no longer waited for. */
const KEYFRAME_LATE_MS = 100
/** 10 % of the packets lost, in the report's 1/256ths. */
export const PLI_HIGH_LOSS_FRACTION = 26
/** An older report says nothing about the path now. */
const REPORT_FRESH_MS = 5_000
const LOSS_BACKOFF_BASE_MS = 1_000
const LOSS_BACKOFF_MAX_MS = 4_000

export type PliSuppression =
  | 'cooldown'
  | 'in-flight'
  | 'keyframe-just-sent'
  | 'keyframe-due'
  | 'loss-backoff'

export class PliResendPolicy {
  private readonly now: () => number
  private lastResendAt: number | null = null
  private lastKeyframeAt: number | null = null
  private keyframeIntervalMs: number | null = null
  private report: { readonly fractionLost: number; readonly at: number } | null = null
  private resendsUnderLoss = 0

  constructor(options: { readonly now: () => number }) {
    this.now = options.now
  }

  /** The last packet of a live keyframe has left. */
  onLiveKeyframeSent(): void {
    const now = this.now()
    if (this.lastKeyframeAt !== null) this.keyframeIntervalMs = now - this.lastKeyframeAt
    this.lastKeyframeAt = now
  }

  onReceiverReport(fractionLost: number): void {
    this.report = { fractionLost, at: this.now() }
    if (fractionLost < PLI_HIGH_LOSS_FRACTION) this.resendsUnderLoss = 0
  }

  /** A keyframe is being sent again in answer to a PLI. */
  onResend(): void {
    this.lastResendAt = this.now()
    if (this.highLoss()) this.resendsUnderLoss += 1
  }

  /** Why a PLI is not answered with a cached keyframe, or null to answer it. */
  suppression(): PliSuppression | null {
    const now = this.now()
    const lossy = this.highLoss()
    // The first PLI of a healthy session is a decoder with no picture yet.
    if (this.lastResendAt === null && !lossy) return null
    if (this.lastResendAt !== null) {
      const since = now - this.lastResendAt
      if (since < PLI_COOLDOWN_MS) return 'cooldown'
      if (lossy && since < this.lossBackoffMs()) return 'loss-backoff'
    }
    if (this.lastKeyframeAt === null) return null
    const sinceKeyframe = now - this.lastKeyframeAt
    if (sinceKeyframe < PLI_KEYFRAME_JUST_SENT_MS) return 'keyframe-just-sent'
    if (this.keyframeIntervalMs === null) return null
    const dueIn = this.keyframeIntervalMs - sinceKeyframe
    return dueIn <= PLI_KEYFRAME_DUE_MS && dueIn >= -KEYFRAME_LATE_MS ? 'keyframe-due' : null
  }

  private highLoss(): boolean {
    return (
      this.report !== null &&
      this.report.fractionLost >= PLI_HIGH_LOSS_FRACTION &&
      this.now() - this.report.at <= REPORT_FRESH_MS
    )
  }

  private lossBackoffMs(): number {
    const doublings = Math.max(0, this.resendsUnderLoss - 1)
    return Math.min(LOSS_BACKOFF_MAX_MS, LOSS_BACKOFF_BASE_MS * 2 ** doublings)
  }
}
