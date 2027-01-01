/**
 * The screen of a test of the live protocol (planning#1792). The test's page draws nothing, but a
 * page learns that its sound arrives late from the picture it shows: so the test keeps a playhead
 * where a page keeps one, and judges the sound against it.
 *
 * The rules are the player's own (`steer`, `PictureHold`, `SoundDelay`): where the playhead belongs
 * behind the newest picture, how far a picture is held back for its sound, and when sound counts as
 * late. What is modelled here is the element they steer: a playhead that runs while pictures are
 * ahead of it and stands when they are not.
 */
import {
  PictureHold,
  RESTART_FROM_MS,
  SoundDelay,
  steer,
} from '@dominevo/ui-library/media-player/without-screen'

/** Between two looks, as the player's sound looks at its picture. */
export const SCREEN_TICK_MS = 100
/** Pictures follow each other so closely at most, for the end of the newest one. */
const PICTURE_MS_AT_MOST = 100

export interface TestScreenInput {
  readonly now: () => number
  /** The sound arrives after its pictures: what a page tells its link. */
  readonly late: () => void
}

export class TestScreen {
  private readonly hold = new PictureHold()
  /** As a browser with a plain media source: the element's speed makes a little good. */
  private readonly delay = new SoundDelay('speed')
  private firstMs: number | null = null
  private newestMs: number | null = null
  private pictureMs = 0
  private playheadMs: number | null = null
  private rate = 1
  private lookedAt: number | null = null
  private movedAt = 0
  private isSettled = false
  /** Where the sound that is here ends, on the run of the pictures. */
  private soundEndMs: number | null = null
  private hasSounded = false

  constructor(private readonly input: TestScreenInput) {}

  /** Another run has another clock: nothing of the one before is on it. */
  begins(): void {
    this.firstMs = null
    this.newestMs = null
    this.playheadMs = null
    this.lookedAt = null
    this.rate = 1
    this.isSettled = false
    this.soundEndMs = null
    this.hasSounded = false
    this.delay.reset()
    this.hold.interrupted()
  }

  /** A picture that is there to be shown, at its time on the run. */
  picture(timeMs: number): void {
    const { newestMs } = this
    if (newestMs !== null && timeMs > newestMs) {
      this.pictureMs = Math.min(PICTURE_MS_AT_MOST, timeMs - newestMs)
    }
    this.firstMs ??= timeMs
    this.newestMs = Math.max(newestMs ?? timeMs, timeMs)
  }

  /** A frame of sound the view plays, placed on the run of the pictures. */
  sound(timeMs: number, frameMs: number): void {
    const endMs = timeMs + frameMs
    this.soundEndMs = Math.max(this.soundEndMs ?? endMs, endMs)
    const { playheadMs } = this
    // Its moment is over: after the first sound was heard that is lateness, not a start.
    const isPast = playheadMs !== null && endMs < playheadMs - this.delay.behindMs - RESTART_FROM_MS
    if (isPast && this.hasSounded) this.input.late()
    this.hasSounded = true
  }

  /** One look: the playhead moves as the player steers it, and the sound is judged against it. */
  tick(): void {
    const { firstMs, newestMs } = this
    if (firstMs === null || newestMs === null) return
    const now = this.input.now()
    const endMs = newestMs + this.pictureMs
    const before = this.playheadMs
    const passedMs = this.lookedAt === null ? 0 : now - this.lookedAt
    this.lookedAt = now
    // The first picture is shown as it arrives.
    let playheadMs = before === null ? firstMs : Math.min(endMs, before + passedMs * this.rate)
    const phase = this.isSettled ? 'live' : 'caught-up'
    this.isSettled = true
    const steering = steer({
      at: playheadMs / 1000,
      ranges: [{ start: firstMs / 1000, end: endMs / 1000 }],
      phase,
      takeoverAt: null,
      targetS: this.hold.targetS,
    })
    const lagS = (endMs - playheadMs) / 1000
    if (steering.seekTo !== null) playheadMs = steering.seekTo * 1000
    if (phase === 'live' && steering.seekTo === null && steering.rate === 1) {
      this.rate = this.hold.rate(now, lagS)
    } else {
      this.hold.interrupted()
      this.rate = steering.rate
    }
    if (before === null || playheadMs !== before) this.movedAt = now
    this.playheadMs = playheadMs
    this.measures(now, playheadMs, passedMs, lagS)
  }

  /** How much sound is here beyond the picture that is shown, as the player's sink measures it. */
  private measures(now: number, playheadMs: number, passedMs: number, lagS: number): void {
    const { soundEndMs, rate } = this
    // The picture stands: whether it goes on is not known, and the sound is not measured against it.
    if (soundEndMs === null || now - this.movedAt > SCREEN_TICK_MS / 2) return
    if (rate < 1) this.delay.gained(passedMs * (1 - rate))
    this.delay.note(now, soundEndMs - playheadMs)
    const wishMs = rate === 1 ? this.delay.wishMs(now) : null
    if (wishMs === null) return
    this.hold.moreBy(wishMs, lagS)
    this.input.late()
  }
}
