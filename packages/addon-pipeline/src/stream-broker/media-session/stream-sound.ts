import type { SoundFrame, SoundListening } from '../camera-sound/sound-frame.js'
import type { LiveSound } from './live-source.js'
import type { PictureClock } from './picture-clock.js'
import type { SessionClock } from './session-clock.js'
import type { SoundLine } from './sound-line.js'

export interface StreamSoundContext {
  readonly clock: SessionClock
  readonly pictures: PictureClock
  readonly sound: LiveSound
  /** Of the stream: it stays when the live pictures go. */
  readonly line: SoundLine
}

/** More than the pictures of a start ever hold. */
const WAITING_MAX_MS = 10_000

/**
 * The sound of one live picture (planning#1368). It is on the clock and in the run of the pictures,
 * and otherwise has nothing to do with them: neither a drop nor other pictures touch it.
 *
 * Sound that is asked for with the stream begins at its first picture, as far back as there is some,
 * and leaves once that picture did. Sound that is asked for later begins at that moment.
 */
export class StreamSound {
  private listening: SoundListening | null = null
  private run = 0
  /** Heard before this, it is not sent. */
  private from = -Infinity
  private pictureLeft = false
  private caughtUp = false
  /** What waits for the first picture, and then leaves one after the other: at once it would be shed. */
  private waiting: readonly SoundFrame[] = []
  private isLeaving = false
  private closed = false

  constructor(private readonly context: StreamSoundContext) {}

  /** @param firstTimeMs of the first picture of the run. */
  begin(run: number, firstTimeMs: number): void {
    this.run = run
    if (this.pictureLeft || !this.context.line.wanted) return
    this.from = Math.max(this.from, this.context.pictures.momentOf(firstTimeMs))
    if (this.listening === null) this.listen()
    else this.waiting = this.waiting.filter(({ heardAtMs }) => heardAtMs >= this.from)
  }

  /** A picture of the stream left. */
  pictureSent(): void {
    if (this.pictureLeft) return
    this.pictureLeft = true
    this.goOn()
  }

  /** The start of the run is over: what still waits is as late as any other sound. */
  startIsOver(): void {
    this.caughtUp = true
    this.goOn()
  }

  set(on: boolean): void {
    if (this.closed || !this.context.line.set(on)) return
    if (!on) {
      this.listening?.close()
      this.listening = null
      this.waiting = []
      this.isLeaving = false
      return
    }
    this.from = this.context.clock.now()
    // Else its first run does it.
    if (this.run > 0) this.listen()
  }

  close(): void {
    this.closed = true
    this.listening?.close()
    this.waiting = []
    this.context.sound.release()
  }

  private listen(): void {
    const { line, sound } = this.context
    const listening = sound.listen({
      onFrame: (frame) => {
        if (line.wanted && !this.closed) this.take(frame)
      },
      onSilence: (reason) => {
        if (!this.closed) line.silent(reason)
      },
    })
    this.listening = listening
    for (const frame of listening.held()) this.take(frame)
  }

  private take(frame: SoundFrame): void {
    if (frame.heardAtMs < this.from || !this.context.line.takes(frame)) return
    const from = frame.heardAtMs - WAITING_MAX_MS
    this.waiting = [...this.waiting.filter(({ heardAtMs }) => heardAtMs >= from), frame]
    this.goOn()
  }

  private goOn(): void {
    if (!this.pictureLeft) return
    while (this.waiting.length > 0 && !this.closed && (this.caughtUp || !this.isLeaving)) {
      const [frame, ...rest] = this.waiting
      this.waiting = rest
      if (frame !== undefined) this.send(frame)
    }
  }

  private send({ heardAtMs, ...frame }: SoundFrame): void {
    const { line, pictures } = this.context
    line.sounds()
    // The carrier may break at any message, and then this stream is closed by now.
    if (this.closed) return
    this.isLeaving = true
    const goes = line.send(
      { ...frame, atMs: heardAtMs },
      {
        place: () => ({ run: this.run, timeMs: pictures.timeOf(heardAtMs) }),
        isLive: this.caughtUp,
        left: () => {
          this.isLeaving = false
          this.goOn()
        },
      },
    )
    if (!goes) this.isLeaving = false
  }
}
