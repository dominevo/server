/**
 * The two per-session markers that split "open -> first picture" per hop:
 * the first VIDEO RTP packet that leaves the hub, and the state of the audio
 * track at that instant. Both are measured from session creation, carry
 * `tags: { deviceId }`, and fire once per session. Neither is gated on the
 * session `debug` flag: one line per session is bounded, and a live open that
 * is slow (or silent) must be explainable without redeploying with debug on.
 */
import type { Logger } from './types.js'

export type FirstVideoRtpPath = 'writeVideoNals' | 'source-rtp'

/** What the session knows about its audio leg when the first video RTP leaves. */
export interface AudioTrackState {
  /** The answer SDP settled an audio sender codec (audio was negotiated). */
  readonly negotiated: boolean
  /** The negotiated sender mime, `null` when no audio codec was settled. */
  readonly senderMime: string | null
  /** An audio RTP packet has already left the hub (the source carries audio). */
  readonly audioRtpSent: boolean
}

export interface FirstRtpMarksInput {
  readonly logger: Logger
  readonly sessionId: string
  readonly deviceId: number
  /** `Date.now()` at session creation: every `sinceCreatedMs` is measured from it. */
  readonly createdAt: number
  readonly now?: () => number
}

export interface FirstVideoRtpInput {
  readonly path: FirstVideoRtpPath
  readonly codec: string
  readonly negotiated: string
  readonly audio: AudioTrackState
}

export class FirstRtpMarks {
  private videoLogged = false
  private readonly now: () => number

  constructor(private readonly input: FirstRtpMarksInput) {
    this.now = input.now ?? Date.now
  }

  /** Called for every sent video packet; logs only the first. */
  onVideoRtp(video: FirstVideoRtpInput): void {
    if (this.videoLogged) return
    this.videoLogged = true
    const { logger, sessionId, deviceId, createdAt } = this.input
    const sinceCreatedMs = this.now() - createdAt
    logger.info('first video RTP sent', {
      tags: { deviceId },
      meta: {
        phase: 'session',
        sessionId,
        deviceId,
        path: video.path,
        codec: video.codec,
        negotiated: video.negotiated,
        sinceCreatedMs,
      },
    })
    // The audio track named at the same instant, so a silent open reads as
    // "negotiated, source has no audio yet" or "never negotiated" at a glance.
    logger.info('audio track state at first video RTP', {
      tags: { deviceId },
      meta: {
        phase: 'session',
        sessionId,
        deviceId,
        audioNegotiated: video.audio.negotiated,
        audioSenderMime: video.audio.senderMime ?? 'none',
        sourceHasAudio: video.audio.audioRtpSent,
        sinceCreatedMs,
      },
    })
  }
}
