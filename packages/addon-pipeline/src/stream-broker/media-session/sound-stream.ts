import { errMsg, type HubMessage } from '@dominevo/types'
import type { SoundFrame, SoundListening } from '../camera-sound/sound-frame.js'
import { SOUND_WAITING_MAX_BYTES, SOUND_WAITING_MAX_MS } from './limits.js'
import type { LiveSound } from './live-source.js'
import type { MediaStream, StreamCommand } from './media-stream.js'
import type { SessionClock } from './session-clock.js'
import type { SoundLine } from './sound-line.js'

export interface SoundStreamContext {
  readonly stream: number
  /** Its run: a stream without pictures has one. */
  readonly run: number
  readonly sound: LiveSound
  readonly line: SoundLine
  readonly lane: { close(): void }
  readonly clock: SessionClock
  readonly say: (message: HubMessage) => void
  /** The source is gone: a view ends there, and so does this. */
  readonly lost: (detail: string) => void
  /** The sound could not be listened to. */
  readonly fail: (detail: string) => void
}

/**
 * A live stream without pictures (D1335): the sound of a camera from the moment it opens, and nothing
 * before it. No `ack` of the page plays a part. What the carrier has not confirmed is bounded by the
 * {@link SoundLine}; what does not fit waits here, and of that the oldest is given up, so that a page
 * which reads again hears what is heard now.
 */
export class SoundStream implements MediaStream {
  private listening: SoundListening | null = null
  private waiting: readonly SoundFrame[] = []
  /** Time 0 of the stream, on the clock of this node. */
  private zeroMs = 0
  /** Heard before this, it is not sent. */
  private from = 0
  private readonly openedAt: number
  private closed = false

  constructor(private readonly context: SoundStreamContext) {
    this.openedAt = context.clock.now()
  }

  begin(): void {
    const { stream, run, clock, say, line } = this.context
    this.zeroMs = clock.now()
    const atMs = Math.round(clock.wallNow())
    say({ t: 'run', stream, run, source: 'live', atMs, rate: 1, ptsBase: 0 })
    say({ t: 'state', stream, state: 'live' })
    // The carrier may break at any message, and then this stream is closed by now.
    if (line.wanted && !this.closed) this.listen()
  }

  ack(): void {}

  arrived(): void {
    this.goOn()
  }

  command(message: StreamCommand): boolean {
    if (message.t !== 'setAudio') return false
    if (!this.context.line.set(message.on)) return true
    if (message.on) this.listen()
    else this.stopListening()
    return true
  }

  needsKbps(): number {
    return 0
  }

  close(): Readonly<Record<string, unknown>> {
    this.closed = true
    this.stopListening()
    this.context.sound.release()
    this.context.lane.close()
    return this.facts()
  }

  facts(): Readonly<Record<string, unknown>> {
    const openMs = Math.round(this.context.clock.now() - this.openedAt)
    return { pictures: false, openMs, ...this.context.line.facts() }
  }

  private listen(): void {
    const { line, sound, clock, fail } = this.context
    this.from = clock.now()
    try {
      // What the camera sound holds from before is left where it is: no backlog.
      this.listening = sound.listen({
        // Whoever plays it has a decoder of AAC-LC.
        plainAac: true,
        onFrame: (frame) => this.take(frame),
        onLost: (detail) => {
          if (!this.closed) this.context.lost(detail)
        },
        onSilence: (reason) => {
          if (!this.closed) line.silent(reason)
        },
      })
    } catch (err) {
      fail(errMsg(err))
    }
  }

  private stopListening(): void {
    this.listening?.close()
    this.listening = null
    this.waiting = []
  }

  private take(frame: SoundFrame): void {
    const { line } = this.context
    if (this.closed || !line.wanted || frame.heardAtMs < this.from || !line.takes(frame)) return
    const waiting = [...this.waiting, frame]
    let ms = waiting.reduce((sum, { durationMs }) => sum + durationMs, 0)
    let bytes = waiting.reduce((sum, { data }) => sum + data.byteLength, 0)
    let gone = 0
    for (const old of waiting) {
      if (ms <= SOUND_WAITING_MAX_MS && bytes <= SOUND_WAITING_MAX_BYTES) break
      ms -= old.durationMs
      bytes -= old.data.byteLength
      gone += 1
    }
    this.waiting = waiting.slice(gone)
    line.gaveUp(gone)
    this.goOn()
  }

  private goOn(): void {
    const { line, run } = this.context
    while (!this.closed && !line.isStuck) {
      const [frame, ...rest] = this.waiting
      if (frame === undefined) return
      this.waiting = rest
      const { heardAtMs, ...sound } = frame
      line.sounds()
      // The carrier may break at any message, and then this stream is closed by now.
      if (this.closed) return
      line.send(
        { ...sound, atMs: heardAtMs },
        { place: () => ({ run, timeMs: heardAtMs - this.zeroMs }), isLive: true, left: () => {} },
      )
    }
  }
}
