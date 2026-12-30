import type { IScopedLogger } from '@dominevo/types'
import type { AudioChildSpawn } from '../aac/aac-encoder-child.js'
import { SharedEncoder } from '../camera-sound/shared-encoder.js'
import { SOUND_OFF_BY_MAX_MS } from '../camera-sound/sound-clock.js'
import type { SilenceReason } from '../camera-sound/sound-frame.js'
import { LeftOutCount, type RecordedSoundFrame } from '../media-session/index.js'
import type { PlacedSound } from '../recorded/recorded-feeder.js'
import type { SoundShape } from '../recorded/segment-sound.js'

export interface SoundReaderDeps {
  readonly deviceId: number
  readonly logger: IScopedLogger
  readonly spawn: AudioChildSpawn
  readonly ffmpegPath: () => string | null
  readonly onFrame: (frame: RecordedSoundFrame) => void
  /** Told when it changes. `null`: there may be some, and the next frame says so. */
  readonly onSilence: (reason: SilenceReason | null) => void
}

/** What goes on after more than this is another position: the encoder begins anew there. */
const GOES_ON_WITHIN_MS = 1_000
const OPUS_RATE = 48_000

type Opus = Extract<SoundShape, { kind: 'opus' }>

/**
 * The sound of the recordings of one stream, as AAC (planning#1368): as it was recorded when that is
 * AAC, else through one encoder, the same as for live pictures. It runs over the ends of the segments,
 * and only while the recording plays at normal speed for somebody who listens.
 */
export class SoundReader {
  private readonly encoder: SharedEncoder
  private isPlaying = false
  /** What the recording itself has to say, at the place that was heard last. */
  private found: SilenceReason | null = null
  private told: SilenceReason | null = null
  /** Where the next packet begins when nothing is missing. */
  private nextMs: number | null = null
  /**
   * The pictures jumped, and no packet came since: what is still in the encoder belongs to them only
   * up to the newest picture.
   */
  private jumpedToMs: number | null = null
  /** Packets that came in and gave no frame, and frames that belong to no picture any more. */
  readonly leftOut = new LeftOutCount()

  constructor(
    private readonly deps: SoundReaderDeps,
    private wanted: boolean,
  ) {
    const { deviceId, logger, spawn, ffmpegPath } = deps
    this.encoder = new SharedEncoder({
      ...{ deviceId, logger, spawn, ffmpegPath },
      now: () => performance.now(),
      onFrame: ({ heardAtMs, ...frame }) => {
        if (this.jumpedToMs === null || heardAtMs <= this.jumpedToMs) {
          this.hand({ ...frame, epochMs: heardAtMs })
        } else this.leftOut.add('position-left')
      },
      onFailed: () => this.finds('failed'),
    })
  }

  set(on: boolean): void {
    this.wanted = on
    if (!on) this.stop()
  }

  /** @param isPlaying at normal speed: at another one, and while it stands still, there is no sound. */
  plays(isPlaying: boolean): void {
    if (isPlaying === this.isPlaying) return
    this.isPlaying = isPlaying
    if (!isPlaying) this.stop()
    this.tell()
  }

  /** A picture that is shown. @param jumped it does not follow the one before it. */
  picture(epochMs: number, jumped: boolean): void {
    if (jumped || this.jumpedToMs !== null) this.jumpedToMs = epochMs
  }

  take({ data, sound, epochMs }: PlacedSound): void {
    if (!this.isPlaying) return this.leftOut.add('not-playing')
    this.jumpedToMs = null
    if (sound.kind !== 'opus') this.stop()
    if (sound.kind === 'none') return this.finds(sound.reason)
    if (sound.kind === 'opus') return this.encode(data, sound, epochMs)
    const { config, durationMs } = sound
    this.hand({ data, config, epochMs, durationMs })
  }

  /** It is known without a packet that there is none. */
  none(reason: SilenceReason): void {
    this.finds(reason)
  }

  close(): void {
    this.isPlaying = false
    this.stop()
  }

  private encode(data: Uint8Array, { channels, durationMs }: Opus, epochMs: number): void {
    if (!this.wanted) return this.leftOut.add('not-listened')
    if (this.deps.ffmpegPath() === null) {
      this.leftOut.add('no-encoder')
      return this.finds('failed')
    }
    const { nextMs } = this
    const off = nextMs === null ? 0 : epochMs - nextMs
    if (off < -SOUND_OFF_BY_MAX_MS || off > GOES_ON_WITHIN_MS) this.encoder.stop()
    // Counted, as the segments of a recording begin and end a little beside each other.
    const at = nextMs === null || Math.abs(off) > SOUND_OFF_BY_MAX_MS ? epochMs : nextMs
    this.nextMs = at + durationMs
    const input = { encoding: 'ogg', sampleRate: OPUS_RATE, channels } as const
    const { buffer, byteOffset, byteLength } = data
    const packet = { data: Buffer.from(buffer, byteOffset, byteLength), input, durationMs }
    if (!this.encoder.feed(packet, at)) this.leftOut.add('encoder-behind')
  }

  private hand(frame: RecordedSoundFrame): void {
    if (!this.isPlaying) return this.leftOut.add('not-playing')
    this.finds(null)
    if (!this.wanted) return this.leftOut.add('not-listened')
    this.deps.onFrame(frame)
  }

  private stop(): void {
    this.encoder.stop()
    this.nextMs = null
  }

  private finds(reason: SilenceReason | null): void {
    this.found = reason
    this.tell()
  }

  private tell(): void {
    const reason = this.isPlaying ? this.found : 'rate'
    if (reason === this.told) return
    this.told = reason
    this.deps.onSilence(reason)
  }
}
