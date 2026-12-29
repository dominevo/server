/**
 * Sound of the hub -> what is heard. An element and media sources of its own, so that nothing that
 * happens to the sound reaches the picture; it asks where the picture is and stays there. One that
 * failed is closed, and its owner makes another.
 *
 * The element is never sent to another moment: after a seek WebKit stays most of a second behind,
 * while a new source that is told to play before anything is in it is heard at once. So the sound
 * starts, and starts again, with the frame that belongs to the picture on the screen.
 */
import type { AudioConfig } from '@dominevo/types/media-protocol'
import type { MediaSourceChoice } from './media-source'
import { frameMsOf, type SoundFrame, SoundFrames } from './sound-frames'
import { SoundRun } from './sound-run'
import { FrameFixer, meansOf, SoundDelay, type SoundMeans, steerSound } from './sound-steering'
import type { PicturePart } from './timeline'

const TICK_MS = 100
/** The picture did not move for so long. */
const STANDING_MS = 300
/** The sound did not. */
const QUIET_MS = 1_000

/** What is on the screen, for the sound to follow. */
export interface PictureMoment {
  readonly part: PicturePart
  /** On the timeline of the stream, between two pictures as well. */
  readonly timeMs: number
  readonly rate: number
}

/** What another element would not play either. */
export type SoundLimit = 'codec' | 'no usable config'

export interface SoundSinkEvents {
  /** Sound comes out of the element, or does not any more. */
  heard(isHeard: boolean): void
  /** The browser wants a touch first (`true`), or allows it now. */
  blocked(isBlocked: boolean): void
  /** This sink is over. */
  failed(detail: string): void
}

const wantsTouch = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'NotAllowedError'

export class SoundSink {
  private readonly frames = new SoundFrames()
  private readonly delay = new SoundDelay()
  private readonly fixer = new FrameFixer()
  private readonly means: SoundMeans
  private readonly tick: ReturnType<typeof setInterval>
  private run: SoundRun
  private startedAt = 0
  private starts = 0
  private picture: { readonly moment: PictureMoment; readonly since: number } | null = null
  private isCorrecting = false
  private lastAtS = 0
  private movedAt: number | null = null
  private isBlocked = false
  private plays = 0
  private isOver = false
  private offMs: number | null = null

  constructor(
    private readonly audio: HTMLAudioElement,
    private readonly choice: MediaSourceChoice,
    private readonly pictureNow: () => PictureMoment | null,
    private readonly events: SoundSinkEvents,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.means = meansOf(choice)
    audio.muted = false
    // Now, in the touch that asked for it if there was one: later the browser may refuse.
    this.run = this.opened()
    this.tick = setInterval(() => this.follow(), TICK_MS)
  }

  /** Between the sound and the picture, as last seen; positive: the sound is ahead. */
  get offsetMs(): number | null {
    return this.offMs
  }

  /** Times it started again to be at the picture. */
  get restarts(): number {
    return Math.max(0, this.starts - 1)
  }

  config(part: PicturePart, config: AudioConfig): void {
    if (this.isOver) return
    const mime = this.frames.config(part, config)
    if (mime === null) return this.cannot('no usable config')
    if (!this.choice.canPlay(mime)) this.cannot('codec')
  }

  frame(part: PicturePart, timeMs: number, payload: Uint8Array): void {
    if (this.isOver) return
    const frame = this.frames.take(part, timeMs, payload)
    // Another one waits until its picture is on the screen.
    if (frame !== null && frame.series === this.run.series) this.add(frame)
  }

  /** A person touched the page, or asks again. */
  tryAgain(): void {
    if (this.isBlocked) this.reopen()
  }

  close(): void {
    if (this.isOver) return
    this.isOver = true
    clearInterval(this.tick)
    this.audio.muted = true
    this.audio.pause()
    this.run.close()
  }

  private cannot(limit: SoundLimit): void {
    this.fail(limit)
  }

  private fail(detail: string): void {
    if (this.isOver) return
    this.close()
    this.events.failed(detail)
  }

  /** A source with nothing in it, told to play. */
  private opened(): SoundRun {
    const run = new SoundRun(
      this.audio,
      this.choice,
      () => this.follow(),
      (detail) => this.fail(detail),
    )
    this.play()
    return run
  }

  private reopen(): void {
    this.run.close()
    this.fixer.sees(null)
    this.isCorrecting = false
    this.audio.playbackRate = 1
    this.run = this.opened()
  }

  private play(): void {
    this.plays += 1
    const call = this.plays
    const settled = (isBlocked: boolean): void => {
      if (this.isOver || call !== this.plays || this.isBlocked === isBlocked) return
      this.isBlocked = isBlocked
      this.events.blocked(isBlocked)
    }
    this.audio.play().then(
      () => settled(false),
      // Anything else is an interruption by the next call; an element that broke says so itself.
      (error: unknown) => settled(wantsTouch(error) || this.isBlocked),
    )
  }

  private add(frame: SoundFrame): void {
    const fate = this.fixer.fateOf(frameMsOf(frame))
    if (fate === 'left-out') this.run.timeline?.leaveOut()
    else if (fate === 'twice') this.run.addTwice(frame)
    else this.run.add(frame)
  }

  private follow(): void {
    if (this.isOver) return
    this.listens()
    const moment = this.pictureNow()
    // It is being moved: what plays goes on until it is known where to.
    if (moment === null || this.isBlocked) return
    const stoodMs = this.stoodMs(moment)
    if (stoodMs >= STANDING_MS) return this.stopsWithIt()
    // Whether it goes on is not known: the sound is not measured against it.
    if (stoodMs > TICK_MS / 2) return this.fixer.sees(null)
    const { part, timeMs } = moment
    const leftMs = this.frames.leftMs(part, timeMs)
    if (leftMs !== null) this.delay.note(this.now(), leftMs)
    const wantedMs = timeMs - this.delay.behindMs
    const due = this.frames.dueAt(part, wantedMs)
    if (due !== null && due.series !== this.run.series) return this.startWith(due)
    this.steer(moment, wantedMs, due)
    this.run.trim()
  }

  private steer(
    { rate: pictureRate }: PictureMoment,
    wantedMs: number,
    due: SoundFrame | null,
  ): void {
    const { audio } = this
    const { timeline } = this.run
    if (timeline === null) return
    const offMs = (audio.currentTime - timeline.at(wantedMs)) * 1000
    const sinceStartMs = this.now() - this.startedAt
    const { means, isCorrecting } = this
    const next = steerSound({ offMs, sinceStartMs, pictureRate, isCorrecting, means })
    if (next.restarts && due !== null) return this.startWith(due)
    this.isCorrecting = next.isCorrecting
    if (audio.playbackRate !== next.rate) audio.playbackRate = next.rate
    if (!this.isPlaying) return this.fixer.sees(null)
    this.offMs = Math.round(offMs - this.delay.behindMs)
    const nextOffMs = (audio.currentTime - timeline.nextAt(wantedMs)) * 1000
    this.fixer.sees(means === 'frames' ? nextOffMs : null)
  }

  private startWith(first: SoundFrame): void {
    if (this.run.series !== null) this.reopen()
    this.startedAt = this.now()
    this.starts += 1
    this.run.start(first)
    for (const frame of this.frames.from(first)) this.run.add(frame)
  }

  /** The picture stands: its sound is over, and starts again with it. */
  private stopsWithIt(): void {
    if (this.run.series === null) return
    this.reopen()
  }

  /** How long the picture did not move. */
  private stoodMs(moment: PictureMoment): number {
    const before = this.picture
    if (before?.moment.part !== moment.part) this.delay.reset()
    if (before?.moment.part !== moment.part || before.moment.timeMs !== moment.timeMs) {
      this.picture = { moment, since: this.now() }
      return 0
    }
    return this.now() - before.since
  }

  private get isPlaying(): boolean {
    return this.movedAt !== null && this.now() - this.movedAt < QUIET_MS
  }

  /** Whether the playhead moves is the only thing that tells whether anything comes out. */
  private listens(): void {
    const { currentTime, paused } = this.audio
    const wasPlaying = this.movedAt !== null
    const isMoving = !paused && currentTime > this.lastAtS
    this.lastAtS = currentTime
    if (isMoving) this.movedAt = this.now()
    else if (!this.isPlaying) this.movedAt = null
    if (wasPlaying !== (this.movedAt !== null)) this.events.heard(!wasPlaying)
  }
}
