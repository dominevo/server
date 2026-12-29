import type { CameraSoundSources } from '../../camera-sounds.js'
import type { SoundFrame, SoundListener } from '../../sound-frame.js'

/** Which streams of a camera have sound, and which are listened to. */
export class FakeSounds implements CameraSoundSources {
  /** Everyone who listens now, by the stream they asked for. */
  readonly listeners = new Map<SoundListener, string>()
  readonly held: SoundFrame[] = []
  /** Every time somebody began to listen. */
  asked = 0

  constructor(readonly available: Set<string> = new Set()) {}

  find: CameraSoundSources['find'] = async (_deviceId, ids) =>
    ids.find((id) => this.available.has(id)) ?? null

  listen: CameraSoundSources['listen'] = (_deviceId, camStreamId, listener) => {
    this.asked += 1
    this.listeners.set(listener, camStreamId)
    return {
      ready: Promise.resolve(),
      held: () => this.held,
      close: () => {
        this.listeners.delete(listener)
      },
    }
  }

  gives(frame: SoundFrame): void {
    this.held.push(frame)
    for (const listener of [...this.listeners.keys()]) listener.onFrame(frame)
  }

  get streams(): readonly string[] {
    return [...this.listeners.values()]
  }
}
