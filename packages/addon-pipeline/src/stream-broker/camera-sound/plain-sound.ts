import type {
  SoundPacket,
  SoundPresence,
  SoundTap,
  TappableSound,
} from '../stream-broker/sound-tap.js'
import { SharedEncoder, type SharedEncoderDeps } from './shared-encoder.js'
import { SoundClock } from './sound-clock.js'

export interface PlainSoundDeps extends SharedEncoderDeps {
  readonly broker: TappableSound
  /** Packets that came before this were heard already, on the stream that was asked before. */
  readonly afterMs: number
  readonly onPresence: (presence: SoundPresence) => void
}

/**
 * The sound of a camera that sends AAC beyond LC, decoded and encoded again for whoever takes plain
 * AAC only (D1335): the path of every other codec, beside the camera's own AAC.
 */
export class PlainSound {
  private readonly clock = new SoundClock()
  private readonly encoder: SharedEncoder
  private tap: SoundTap | null = null
  private isStopped = false

  constructor(private readonly deps: PlainSoundDeps) {
    this.encoder = new SharedEncoder(deps)
  }

  start(): void {
    const tap = this.deps.broker.tapSound({
      plainAac: true,
      onPacket: (packet) => this.take(packet),
      onPresence: (presence) => {
        if (!this.isStopped) this.deps.onPresence(presence)
      },
      // The camera's own tap ends with it, and asks for the source again.
      onEnded: () => this.stop(),
    })
    if (this.isStopped) tap.close()
    else this.tap = tap
  }

  stop(): void {
    this.isStopped = true
    this.tap?.close()
    this.tap = null
    this.encoder.stop()
  }

  private take(packet: SoundPacket): void {
    if (this.isStopped || packet.kind !== 'pcm' || packet.arrivedAtMs <= this.deps.afterMs) return
    this.encoder.feed(packet, this.clock.place(packet.durationMs, packet.arrivedAtMs))
  }
}
