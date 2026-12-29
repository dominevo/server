import { aacLcConfig } from '../../../aac/audio-config.js'
import type {
  SoundFrame,
  SoundListener,
  SoundListening,
} from '../../../camera-sound/sound-frame.js'
import type { LiveSound } from '../../live-source.js'
import type { FakeClock } from './fake-clock.js'

export const SOUND_FRAME_MS = 64
export const configOf = (sampleRate: number) => {
  const config = aacLcConfig({ sampleRate, channels: 1 })
  if (config === null) throw new Error('no such rate')
  return config
}

interface SoundShape {
  /** What it held already when the clock of the spec began. */
  readonly heldMs?: number
  /** From the last sample of a frame to the frame. */
  readonly delayMs?: number
  readonly frameBytes?: number
}

/** The sound of a camera: a frame every 64 ms, each filled with the byte of its number. */
export class SyntheticSound implements LiveSound {
  readonly listeners = new Set<SoundListener>()
  /** Every time it was listened to. */
  asked = 0
  released = 0
  config = configOf(16_000)
  silent = false
  private frames: readonly SoundFrame[] = []

  constructor(
    private readonly clock: FakeClock,
    { heldMs = 0, delayMs = 0, frameBytes = 250 }: SoundShape = {},
  ) {
    const heard = Math.floor(heldMs / SOUND_FRAME_MS)
    const make = (heardAtMs: number): SoundFrame => ({
      data: new Uint8Array(frameBytes).fill(Math.round(heardAtMs / SOUND_FRAME_MS) & 0xff),
      config: this.config,
      heardAtMs,
      durationMs: SOUND_FRAME_MS,
    })
    this.frames = Array.from({ length: heard }, (_, n) => make((n - heard) * SOUND_FRAME_MS))
    const tick = (heardAtMs: number, ms: number): void => {
      clock.after(ms, () => {
        tick(heardAtMs + SOUND_FRAME_MS, SOUND_FRAME_MS)
        if (this.silent) return
        const frame = make(heardAtMs)
        this.frames = [...this.frames, frame]
        for (const { onFrame } of this.listeners) onFrame(frame)
      })
    }
    tick(clock.now(), SOUND_FRAME_MS + delayMs)
  }

  listen(listener: SoundListener): SoundListening {
    this.asked += 1
    this.listeners.add(listener)
    return {
      ready: Promise.resolve(),
      held: () => this.frames,
      close: () => {
        this.listeners.delete(listener)
      },
    }
  }

  /** One frame beside the others, with these bytes. */
  gives(data: Uint8Array, aheadMs = 0): void {
    const { config } = this
    const frame = {
      data,
      config,
      heardAtMs: this.clock.now() + aheadMs,
      durationMs: SOUND_FRAME_MS,
    }
    for (const { onFrame } of this.listeners) onFrame(frame)
  }

  release(): void {
    this.released += 1
  }

  fallsSilent(reason: Parameters<SoundListener['onSilence']>[0]): void {
    this.silent = true
    for (const { onSilence } of this.listeners) onSilence(reason)
  }
}
