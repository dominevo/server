import type { SoundPresence } from '../stream-broker/sound-tap.js'
import { CameraSound, type CameraSoundsDeps } from './camera-sound.js'
import type { SoundListener, SoundListening } from './sound-frame.js'

/** A source that is dialled says what it has with its first answer. */
const PRESENCE_MAX_MS = 1_500

/** The sound of the cameras of this node, each once however many listen. */
export interface CameraSoundSources {
  /** Whether this stream has sound to ask for. Starts nothing; waits a moment for a source not known yet. */
  presence(deviceId: number, camStreamId: string, signal: AbortSignal): Promise<SoundPresence>
  listen(deviceId: number, camStreamId: string, listener: SoundListener): SoundListening
}

export class CameraSounds implements CameraSoundSources {
  private readonly cameras = new Map<number, CameraSound>()

  constructor(private readonly deps: CameraSoundsDeps) {}

  /** Cameras that are listened to now. */
  get size(): number {
    return this.cameras.size
  }

  async presence(
    deviceId: number,
    camStreamId: string,
    signal: AbortSignal,
  ): Promise<SoundPresence> {
    const broker = await this.deps.brokerOf(deviceId, camStreamId)
    if (broker === null) return 'unknown'
    if (broker.soundPresence !== 'unknown' || signal.aborted) return broker.soundPresence
    return new Promise((resolve) => {
      const settle = (): void => {
        cancel()
        stop()
        signal.removeEventListener('abort', settle)
        resolve(broker.soundPresence)
      }
      const cancel = this.deps.clock.after(PRESENCE_MAX_MS, settle)
      const stop = broker.watchSoundPresence(settle)
      signal.addEventListener('abort', settle)
    })
  }

  listen(deviceId: number, camStreamId: string, listener: SoundListener): SoundListening {
    const camera = this.cameras.get(deviceId) ?? this.open(deviceId)
    return camera.listen(camStreamId, listener)
  }

  private open(deviceId: number): CameraSound {
    const camera: CameraSound = new CameraSound(deviceId, this.deps, () => {
      if (this.cameras.get(deviceId) === camera) this.cameras.delete(deviceId)
    })
    this.cameras.set(deviceId, camera)
    return camera
  }
}
