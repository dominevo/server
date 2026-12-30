import type { RecordedSoundFrame } from './recorded-source.js'
import type { SoundLine, SoundPlace } from './sound-line.js'

/** `later`: its picture is not there yet. `never`: its picture was not sent, or is of another run. */
export type RecordedPlace = SoundPlace | 'later' | 'never'

/** The reader is held long before this. */
const WAITING_MAX_MS = 10_000

/**
 * The sound of a recording, in the run of its pictures (planning#1368). A frame waits for the picture
 * of its moment, and they leave one after the other: at once they would be shed.
 */
export class RecordedSound {
  private waiting: readonly RecordedSoundFrame[] = []
  private isLeaving = false

  constructor(
    private readonly line: SoundLine,
    private readonly placeOf: (epochMs: number) => RecordedPlace,
  ) {}

  take(frame: RecordedSoundFrame): void {
    if (!this.line.wanted) return this.line.leftOut.add('not-listened')
    if (!this.line.takes(frame)) return
    const from = frame.epochMs - WAITING_MAX_MS
    const waiting = this.waiting.filter(({ epochMs }) => epochMs >= from)
    this.line.leftOut.add('waited-too-long', this.waiting.length - waiting.length)
    this.waiting = [...waiting, frame]
    this.goOn()
  }

  /** A picture was taken, or a run began. */
  goOn(): void {
    while (this.waiting.length > 0 && !this.isLeaving) {
      const [frame, ...rest] = this.waiting
      if (frame === undefined) return
      const place = this.placeOf(frame.epochMs)
      if (place === 'later') return
      this.waiting = rest
      if (place === 'never') this.line.leftOut.add('no-picture')
      else this.send(frame)
    }
  }

  /** The lane gave up the frame that was leaving. */
  gaveUp(): void {
    this.isLeaving = false
  }

  drop(): void {
    this.line.leftOut.add('position-left', this.waiting.length)
    this.waiting = []
    this.isLeaving = false
  }

  private send({ epochMs, ...frame }: RecordedSoundFrame): void {
    this.line.sounds()
    this.isLeaving = true
    this.line.send(
      { ...frame, atMs: epochMs },
      {
        place: () => {
          const place = this.placeOf(epochMs)
          return typeof place === 'string' ? null : place
        },
        // The reader waits for the page, so nothing of a recording comes too late.
        isLive: false,
        left: () => {
          this.isLeaving = false
          this.goOn()
        },
      },
    )
  }
}
