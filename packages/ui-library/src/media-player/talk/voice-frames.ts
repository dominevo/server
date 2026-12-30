/** The samples of a microphone as the frames that travel: mu-law, 8 kHz, 40 ms each. */
import { toMuLaw } from './mu-law'
import { ToVoiceRate, VOICE_RATE } from './to-voice-rate'

export const FRAME_MS = 40
const FRAME_BYTES = (FRAME_MS * VOICE_RATE) / 1_000

export interface VoiceFrame {
  readonly payload: Uint8Array
  /** So long before the newest sample its last one was spoken. */
  readonly beforeMs: number
}

export class VoiceFrames {
  private down: ToVoiceRate | null = null
  private rate = 0
  private frame = new Uint8Array(FRAME_BYTES)
  private filled = 0

  /** @throws RangeError for a rate below that of the voice. */
  take(samples: Float32Array, rate: number): readonly VoiceFrame[] {
    // Another microphone, as when a headset is put on.
    if (this.down === null || rate !== this.rate) this.down = new ToVoiceRate(rate)
    this.rate = rate
    const voice = this.down.take(samples)
    const frames: VoiceFrame[] = []
    voice.forEach((sample, at) => {
      this.frame[this.filled] = toMuLaw(sample)
      this.filled += 1
      if (this.filled < FRAME_BYTES) return
      const beforeMs = ((voice.length - 1 - at) * 1_000) / VOICE_RATE
      frames.push({ payload: this.frame, beforeMs })
      this.frame = new Uint8Array(FRAME_BYTES)
      this.filled = 0
    })
    return frames
  }
}
