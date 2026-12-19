/**
 * The per-device talk lease of the stream-broker (planning#1282 P3e-1).
 *
 * A camera's speaker has ONE talker. A watch talk session and the WebRTC talk-back (the
 * `TalkbackBridge`) both take this lease before they open the camera's talk session, so a second
 * talker is REFUSED rather than superseded. The lease is synchronous: two requests racing for
 * one camera cannot both win.
 */

/** Who holds a camera's speaker. */
export type TalkHolder = 'watch' | 'webrtc'

/** Retry hint when the holder cannot say when it will stop (a WebRTC talk-back). */
export const TALK_BUSY_DEFAULT_RETRY_S = 10

export type TalkLeaseVerdict =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly holder: TalkHolder
      readonly retryAfterS: number
    }

/** What the WebRTC talk-back bridge needs from the lease. */
export interface TalkLeasePort {
  tryAcquire(deviceId: number, holder: TalkHolder, endsAt?: number): TalkLeaseVerdict
  release(deviceId: number, holder: TalkHolder): void
}

interface Held {
  readonly holder: TalkHolder
  readonly endsAt: number | null
  readonly since: number
}

/** A talker as the broker's client list shows it. */
export interface TalkHolderInfo {
  readonly deviceId: number
  readonly holder: TalkHolder
  readonly since: number
}

export class TalkLeases implements TalkLeasePort {
  private readonly held = new Map<number, Held>()

  constructor(private readonly now: () => number = Date.now) {}

  tryAcquire(deviceId: number, holder: TalkHolder, endsAt?: number): TalkLeaseVerdict {
    const current = this.held.get(deviceId)
    if (current !== undefined) {
      const remainingS =
        current.endsAt === null
          ? TALK_BUSY_DEFAULT_RETRY_S
          : Math.max(1, Math.ceil((current.endsAt - this.now()) / 1000))
      return { ok: false, holder: current.holder, retryAfterS: remainingS }
    }
    this.held.set(deviceId, { holder, endsAt: endsAt ?? null, since: this.now() })
    return { ok: true }
  }

  /** Releases only a lease `holder` owns: a late release cannot free another talker's. */
  release(deviceId: number, holder: TalkHolder): void {
    if (this.held.get(deviceId)?.holder === holder) this.held.delete(deviceId)
  }

  /** The talker holding `deviceId`'s speaker, with when it took it; `null` when free. */
  describe(deviceId: number): TalkHolderInfo | null {
    const held = this.held.get(deviceId)
    return held === undefined ? null : { deviceId, holder: held.holder, since: held.since }
  }

  holderOf(deviceId: number): TalkHolder | null {
    return this.held.get(deviceId)?.holder ?? null
  }
}
