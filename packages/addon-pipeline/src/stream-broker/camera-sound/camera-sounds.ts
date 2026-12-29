import type { SoundPresence, TappableSound } from '../stream-broker/sound-tap.js'
import { CameraSound, type CameraSoundsDeps } from './camera-sound.js'
import type { SoundListener, SoundListening } from './sound-frame.js'

/** A source that is dialled says what it has with its first answer, a pushed one soon after it. */
const PRESENCE_MAX_MS = 700

/** The sound of the cameras of this node, each once however many listen. */
export interface CameraSoundSources {
  /**
   * The first of these streams of a camera that has sound to ask for, `null` when there is none.
   * Starts nothing. The first one is waited for a moment when it is not known yet; the others are
   * not dialled to find out.
   */
  find(
    deviceId: number,
    camStreamIds: readonly [string, ...string[]],
    signal: AbortSignal,
  ): Promise<string | null>
  listen(deviceId: number, camStreamId: string, listener: SoundListener): SoundListening
}

export interface CameraSoundsPorts extends CameraSoundsDeps {
  /** The broker of a stream when there is one: none is made. */
  readonly brokerIfAny: (deviceId: number, camStreamId: string) => TappableSound | null
}

export class CameraSounds implements CameraSoundSources {
  private readonly cameras = new Map<number, CameraSound>()

  constructor(private readonly deps: CameraSoundsPorts) {}

  /** Cameras that are listened to now. */
  get size(): number {
    return this.cameras.size
  }

  async find(
    deviceId: number,
    [served, ...others]: readonly [string, ...string[]],
    signal: AbortSignal,
  ): Promise<string | null> {
    if ((await this.presence(deviceId, served, signal)) === 'available') return served
    const { brokerIfAny } = this.deps
    const known = others.find((id) => brokerIfAny(deviceId, id)?.soundPresence === 'available')
    return known ?? null
  }

  private async presence(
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
