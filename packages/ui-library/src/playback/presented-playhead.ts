/**
 * presented-playhead — reports the recorded epoch of the frame the browser is
 * actually SHOWING, at most once per {@link PRESENTED_REPORT_MS}.
 *
 * The hub's `position` message names the send cursor (ahead of the picture by
 * the network and the jitter buffer) and, when it can, the RTP stamp of that
 * push. Each presented frame carries its own RTP stamp through
 * `requestVideoFrameCallback` metadata; `presented-clock` maps one onto the
 * other. This is the DOM half of that: one re-armed frame subscription,
 * throttled, dropped the moment the mapping stops being true.
 *
 * Extracted from the embed's `RecordedTrackSession` (`armPresented`), without
 * the datachannel, held intents or quality upgrade around it.
 */
import { anchorFromPosition, presentedEpoch, type PresentedAnchor } from './presented-clock'

/** The most often a presented epoch is reported. */
export const PRESENTED_REPORT_MS = 200

type FrameCallback = (now: number, metadata?: { readonly rtpTimestamp?: number }) => void

/** The slice of an HTMLVideoElement the clock needs. */
export interface PresentedVideoLike {
  requestVideoFrameCallback?(cb: FrameCallback): number
  cancelVideoFrameCallback?(handle: number): void
}

export interface PresentedPlayheadDeps {
  readonly video: () => PresentedVideoLike | null
  readonly onPresented: (epochMs: number) => void
  readonly now?: () => number
}

/** The `position` fields the anchor is built from. */
export interface PositionStamp {
  readonly epochMs: number
  readonly rtpTs?: number
  readonly rtpHz?: number
  readonly rate?: number
}

export class PresentedPlayhead {
  private anchor: PresentedAnchor | null = null
  private handle: number | null = null
  /** The element the pending frame callback was requested on. */
  private armedOn: PresentedVideoLike | null = null
  private lastReportAt = Number.NEGATIVE_INFINITY
  /** The newest epoch the throttle held back, reported once the window ends. */
  private trailing: number | null = null
  private trailingTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(private readonly deps: PresentedPlayheadDeps) {}

  /** A `position` message arrived: re-anchor and make sure a frame is awaited. */
  onPosition(msg: PositionStamp): void {
    this.anchor = anchorFromPosition(msg)
    if (this.anchor === null) {
      this.invalidate()
      return
    }
    this.arm()
  }

  /**
   * A pointer move was sent (seek, rate change, go-live…): a frame presented
   * before the hub answers belongs to the OLD pointer. Mapping it through the
   * old anchor would show the previous position after a seek.
   */
  invalidate(): void {
    this.anchor = null
    this.clearTrailing()
    this.cancelPending()
  }

  dispose(): void {
    this.disposed = true
    this.invalidate()
  }

  private clearTrailing(): void {
    this.trailing = null
    if (this.trailingTimer !== null) clearTimeout(this.trailingTimer)
    this.trailingTimer = null
  }

  /** Cancel through the element the callback was requested on, even if it is gone from the page. */
  private cancelPending(): void {
    if (this.handle !== null) this.armedOn?.cancelVideoFrameCallback?.(this.handle)
    this.handle = null
    this.armedOn = null
  }

  private report(epoch: number, at: number): void {
    this.lastReportAt = at
    this.deps.onPresented(epoch)
  }

  private arm(): void {
    if (this.disposed) return
    const video = this.deps.video()
    // The <video> was replaced (a reconnect): the old element's callback would
    // never fire, so it is dropped and one is requested on the new element.
    if (this.handle !== null && this.armedOn !== video) this.cancelPending()
    if (this.handle !== null) return
    if (!video?.requestVideoFrameCallback) return
    this.armedOn = video
    this.handle = video.requestVideoFrameCallback((_now, metadata) => {
      this.handle = null
      this.armedOn = null
      if (this.disposed) return
      const epoch = presentedEpoch(this.anchor, metadata?.rtpTimestamp)
      const at = (this.deps.now ?? Date.now)()
      if (epoch !== null) {
        const since = at - this.lastReportAt
        if (since >= PRESENTED_REPORT_MS) {
          this.clearTrailing()
          this.report(epoch, at)
        } else {
          // Inside the window: keep the newest and report it when the window
          // ends, so the last frame before playback stops is never lost.
          this.trailing = epoch
          if (this.trailingTimer === null) {
            this.trailingTimer = setTimeout(() => {
              this.trailingTimer = null
              const held = this.trailing
              this.trailing = null
              if (held !== null && !this.disposed) this.report(held, (this.deps.now ?? Date.now)())
            }, PRESENTED_REPORT_MS - since)
          }
        }
      }
      if (this.anchor !== null) this.arm()
    })
  }
}
