/**
 * When a talker asks a camera for its speaker again (planning#1368, D1326). WebRTC, HomeKit and ONVIF
 * send sound for as long as their client does, so each of them opens a talk session by itself, and
 * another one when it is over. This is the one rule for all three.
 *
 * - A start that was refused, and a session that was heard and then ended: again after
 *   {@link TALK_RETRY_FIRST_MS}.
 * - A session that ended without one frame the camera took: the wait doubles, up to
 *   {@link TALK_RETRY_MAX_MS}. A camera that cannot play this sound is not woken, and its speaker not
 *   held, over and over.
 * - A frame that was taken, and a talker that was quiet, start from the beginning.
 */
import { SPEAKER_QUIET_MS, TALK_REFUSED_IN_A_ROW_MAX } from './speaker-hold.js'

export const TALK_RETRY_FIRST_MS = 1_000
export const TALK_RETRY_MAX_MS = 60_000

export class TalkRetry {
  private notBefore = 0
  private waitMs = TALK_RETRY_FIRST_MS
  private soundAt: number | null = null
  private refusedInARow = 0
  /** The camera took a frame of the session that is on. */
  private taken = false
  /** The last session ended without a frame that was taken. */
  private unheard = false
  private busySaid = false

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** The client sent sound. For every frame, also one that goes nowhere. */
  sound(): void {
    const now = this.now()
    if (this.soundAt !== null && now - this.soundAt >= SPEAKER_QUIET_MS) this.startAfresh()
    this.soundAt = now
  }

  /** May a session be asked for now? */
  due(): boolean {
    return this.now() >= this.notBefore
  }

  /** `true` after a session that was not heard at all: what follows was said already. */
  get repeats(): boolean {
    return this.unheard
  }

  /** A session is open. */
  opened(): void {
    this.taken = false
    this.refusedInARow = 0
    this.busySaid = false
  }

  /** The camera took a frame. */
  accepted(): void {
    this.taken = true
    this.unheard = false
    this.refusedInARow = 0
    this.waitMs = TALK_RETRY_FIRST_MS
  }

  /** The camera did not take a frame. @returns `true` when the session is to be ended. */
  refused(): boolean {
    this.refusedInARow += 1
    return this.refusedInARow >= TALK_REFUSED_IN_A_ROW_MAX
  }

  /** The session is over, and the client goes on. */
  ended(): void {
    this.notBefore = this.now() + this.waitMs
    if (this.taken) return
    this.unheard = true
    this.waitMs = Math.min(this.waitMs * 2, TALK_RETRY_MAX_MS)
  }

  /** The camera did not open a session. */
  notOpened(): void {
    this.notBefore = this.now() + TALK_RETRY_FIRST_MS
  }

  /** Somebody else has the speaker. @returns `true` the first time, for one log line a busy period. */
  busy(): boolean {
    const first = !this.busySaid
    this.busySaid = true
    return first
  }

  private startAfresh(): void {
    this.notBefore = 0
    this.waitMs = TALK_RETRY_FIRST_MS
    this.unheard = false
    this.busySaid = false
  }
}
