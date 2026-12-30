import type { MediaMessage } from '@dominevo/types'

/** G.711 µ-law, mono: a byte is an eighth of a millisecond. */
const BYTES_PER_MS = 8
/** The longest frame there is: 40 ms. */
export const VOICE_FRAME_MAX_BYTES = 40 * BYTES_PER_MS
/** What is later than this never reaches the camera. */
export const VOICE_LATE_MAX_MS = 300
/** Speech comes as fast as it is spoken. What a slow link held back comes at once: so much of it. */
const AT_ONCE_MAX_MS = 1_000
/** Clocks of a page and a hub are not the same. */
const FASTER_THAN_SPEECH = 1.05

export type VoiceVerdict =
  /** `lateMs`: how late it is by now. */
  | { readonly take: true; lateMs(): number }
  /** `read`: it is confirmed all the same, or a page that waits for it would never go on. */
  | { readonly take: false; readonly read: boolean; readonly why: VoiceDrop }

export type VoiceDrop = 'malformed' | 'too-late' | 'too-fast'

/** Sequence numbers go round at 32 bits. */
const isAfter = (seq: number, than: number): boolean => {
  const ahead = (seq - than) >>> 0
  return ahead !== 0 && ahead < 0x8000_0000
}

/**
 * Which voice frames of one talk go to the camera. A frame says when it was spoken, in ms since the
 * page sent `talk.start`: the message with the least delay so far, `talk.start` first, is what "in
 * time" is measured from.
 */
export class VoiceIntake {
  private newest: number | null = null
  /** The hub's time of the page's moment zero. */
  private zero: number
  private allowedMs = AT_ONCE_MAX_MS
  private countedAt: number

  constructor(private readonly now: () => number) {
    this.zero = now()
    this.countedAt = this.zero
  }

  take({ header, payload }: MediaMessage): VoiceVerdict {
    const now = this.now()
    const old = this.newest !== null && !isAfter(header.seq, this.newest)
    if (old || payload.byteLength === 0 || payload.byteLength > VOICE_FRAME_MAX_BYTES) {
      return { take: false, read: false, why: 'malformed' }
    }
    this.newest = header.seq
    this.zero = Math.min(this.zero, now - header.timeMs)
    const lateMs = (): number => this.now() - this.zero - header.timeMs
    if (lateMs() > VOICE_LATE_MAX_MS) return { take: false, read: true, why: 'too-late' }
    const earned = (now - this.countedAt) * FASTER_THAN_SPEECH
    this.allowedMs = Math.min(AT_ONCE_MAX_MS, this.allowedMs + earned)
    this.countedAt = now
    const lasts = payload.byteLength / BYTES_PER_MS
    if (this.allowedMs < lasts) return { take: false, read: false, why: 'too-fast' }
    this.allowedMs -= lasts
    return { take: true, lateMs }
  }
}
