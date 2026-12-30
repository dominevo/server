/**
 * Whether a voice frame may go now. One that may not is thrown away: a voice that queues behind a slow
 * link is late for the rest of the talk.
 */

/** Handed to the browser and not on the network yet: about half a second of voice. */
export const WAITING_MAX_BYTES = 4_096
/** Longer than the way there and back takes on a link that can be talked over. */
export const UNCONFIRMED_MAX_MS = 1_000
/** So much voice without a word of the hub: the link is dead. On one that is only slow the word is late, and comes. */
export const UNHEARD_MAX_MS = 5_000
/** Of a longer pause between two frames only so much counts: the page stood still, or nothing was said. */
const PAUSE_COUNTS_MS = 200

interface Sent {
  readonly seq: number
  readonly at: number
}

export class VoiceWindow {
  private unconfirmed: readonly Sent[] = []
  private lastAt = -Infinity
  private dueAt: number | null = null
  private unheardMs = 0

  /** Asked once for each frame, whether it may go or not. `true`: nobody hears this voice. */
  isUnheard(now: number): boolean {
    this.unheardMs += Math.min(now - (this.dueAt ?? now), PAUSE_COUNTS_MS)
    this.dueAt = now
    return this.unheardMs > UNHEARD_MAX_MS
  }

  mayGo(now: number, waitingBytes: number): boolean {
    if (waitingBytes > WAITING_MAX_BYTES) return false
    const [oldest] = this.unconfirmed
    if (oldest === undefined || now - oldest.at <= UNCONFIRMED_MAX_MS) return true
    // One asks whether the link is back: the hub confirms only what reaches it.
    return now - this.lastAt >= UNCONFIRMED_MAX_MS
  }

  sent(seq: number, now: number): void {
    this.unconfirmed = [...this.unconfirmed, { seq, at: now }]
    this.lastAt = now
  }

  /** The hub names the newest one it has read. */
  confirmed(seq: number): void {
    this.unheardMs = 0
    this.unconfirmed = this.unconfirmed.filter((sent) => sent.seq > seq)
  }
}
