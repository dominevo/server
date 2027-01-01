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
import {
  FrameFixer,
  meansOf,
  RESTART_FROM_MS,
  RestartLimit,
  SoundDelay,
  type SoundMeans,
  START_MAX_MS,
  START_SETTLES_MS,
  StartLead,
  steerSound,
} from './sound-steering'
import { SoundStalls, type SoundTally } from './sound-tally'
import { BADLY_TIMED_MS } from './sound-timeline'
import type { PicturePart } from './timeline'

const TICK_MS = 100
/** The picture did not move for so long. */
const STANDING_MS = 300
/** The sound did not. */
const QUIET_MS = 1_000
/** It never starts, or is late again after each start. */
const TOO_SLOW = 'cannot keep up'

/** What is on the screen, for the sound to follow. */
export interface PictureMoment {
  readonly part: PicturePart
  /** On the timeline of the stream, between two pictures as well. */
  readonly timeMs: number
  readonly rate: number
  /** Of a recording: it may be sent anywhere, or go at a speed that has no sound. */
  readonly isRecorded?: boolean
}

/** Why the sound of a stream cannot be played: another element would not either. */
export type SoundLimit = 'codec' | 'no usable config' | 'no config'

export interface SoundSinkEvents {
  /** Sound comes out of the element, or does not any more. */
  heard(isHeard: boolean): void
  /** The browser wants a touch first (`true`), or allows it now. */
  blocked(isBlocked: boolean): void
  /** It arrives too late for the picture on the screen, by so much. Said until that is better. */
  late(ms: number): void
  /** A frame arrived after its moment, and was left out. */
  overdue?(): void
  /** This sink is over. */
  failed(detail: string): void
}

const wantsTouch = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'NotAllowedError'

export class SoundSink {
  private readonly frames = new SoundFrames()
  private readonly delay: SoundDelay
  private readonly fixer = new FrameFixer()
  private readonly lead = new StartLead()
  private readonly limit = new RestartLimit()
  private readonly stalls = new SoundStalls()
  private readonly means: SoundMeans
  private readonly tick: ReturnType<typeof setInterval>
  private run: SoundRun
  private startedAt = 0
  /** What plays was made for this one. */
  private startedOn: PicturePart | null = null
  private isOfRecording = false
  private hasBegun = false
  private measuredAt = 0
  private restartCount = 0
  private picture: { readonly moment: PictureMoment; readonly since: number } | null = null
  private isCorrecting = false
  private lastAtS = 0
  private movedAt: number | null = null
  /** At the last look. Not told by the clock, which never reads the same twice. */
  private hasMoved = false
  /** Said to the owner, until something is heard. */
  private isBlocked = false
  /** The last call was turned down: nothing is prepared before the next one. */
  private isRefused = false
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
    this.delay = new SoundDelay(this.means)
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
    return this.restartCount
  }

  get tally(): SoundTally {
    return this.stalls.tally
  }

  knows(part: PicturePart): boolean {
    return this.frames.has(part)
  }

  /** @param config `null`: it could not be read. @returns why frames of it are not taken. */
  config(part: PicturePart, config: AudioConfig | null): SoundLimit | null {
    const mime = config === null ? null : this.frames.config(part, config)
    if (mime !== null && this.choice.canPlay(mime)) return null
    this.frames.forget(part)
    return mime === null ? 'no usable config' : 'codec'
  }

  frame(part: PicturePart, timeMs: number, payload: Uint8Array): void {
    if (this.isOver) return
    const before = this.frames.newest(part)
    const frame = this.frames.take(part, timeMs, payload)
    const missingMs = before === undefined || frame === null ? 0 : holeBetween(before, frame)
    if (missingMs > 0) this.stalls.holed(missingMs)
    // Another one waits until its picture is on the screen.
    if (frame === null) return
    if (this.isPast(frame)) {
      // Before the sound of this picture was heard it is what a start leaves behind, not lateness.
      if (this.hasBegun && this.startedOn === frame.part) this.events.overdue?.()
      return
    }
    if (frame.series === this.run.series) this.add(frame)
  }

  /**
   * Live sound whose moment is over, as after a line that stood: played where the element is, it
   * would be heard late and at once. It is left out, and the sound starts again at its picture.
   */
  private isPast(frame: SoundFrame): boolean {
    const moment = this.pictureNow()
    if (moment === null || moment.part !== frame.part || moment.isRecorded === true) return false
    const wantedMs = moment.timeMs - this.delay.behindMs
    return frame.timeMs + frameMsOf(frame) < wantedMs - RESTART_FROM_MS
  }

  /**
   * A person touched the page, or asks again. One touch is several events, and only some of them
   * count for the browser: each is used.
   */
  tryAgain(): void {
    if (!this.isBlocked) return
    if (this.isRefused && this.run.series !== null) this.reopen()
    else this.play()
  }

  close(): void {
    if (this.isOver) return
    this.isOver = true
    clearInterval(this.tick)
    this.audio.muted = true
    this.audio.pause()
    this.run.close()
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
    // It is answered only once there is something to play, so that must not wait for the answer.
    this.isRefused = false
    const settled = (isBlocked: boolean, isRefused = false): void => {
      if (this.isOver || call !== this.plays) return
      this.isRefused = isRefused
      if (this.isBlocked === isBlocked) return
      this.isBlocked = isBlocked
      this.events.blocked(isBlocked)
    }
    this.audio.play().then(
      () => settled(false),
      // Anything else is an interruption by the next call; an element that broke says so itself.
      (error: unknown) => settled(wantsTouch(error) || this.isBlocked, wantsTouch(error)),
    )
  }

  private add(frame: SoundFrame): void {
    const fate = this.fixer.fateOf(frameMsOf(frame))
    if (fate === 'left-out') this.run.timeline?.leaveOut()
    else if (fate === 'twice') this.run.addTwice(frame, this.wantedMsOf(frame.part))
    else this.run.add(frame, this.wantedMsOf(frame.part))
  }

  /** Where the sound of that part belongs now. */
  private wantedMsOf(part: PicturePart): number | undefined {
    const moment = this.pictureNow()
    return moment?.part === part ? moment.timeMs - this.delay.behindMs : undefined
  }

  private follow(): void {
    if (this.isOver) return
    this.listens()
    const moment = this.pictureNow()
    // It is being moved: what plays goes on until it is known where to.
    if (moment === null || this.isRefused) return this.stalls.excuses()
    const stoodMs = this.stoodMs(moment)
    if (stoodMs >= STANDING_MS) return this.stopsWithIt()
    // Whether it goes on is not known: the sound is not measured against it.
    if (stoodMs > TICK_MS / 2) return this.fixer.sees(null)
    // What plays is not sound of this stream: its standing says nothing about it.
    if (this.startedOn === moment.part) this.stalls.sees(this.hasMoved, this.now())
    else this.stalls.excuses()
    const { part, timeMs } = moment
    this.measures(moment)
    const wantedMs = timeMs - this.delay.behindMs
    const due = this.frames.dueAt(part, wantedMs)
    // What plays belongs to another place, and nothing says that sound of this one comes.
    const isElsewhere = due === null && this.startedOn !== part
    if (isElsewhere && (moment.isRecorded === true || this.isOfRecording)) return this.stopsWithIt()
    if (due !== null && due.series !== this.run.series) return this.changes(moment, wantedMs)
    this.steer(moment, wantedMs, due !== null)
    this.run.trim()
  }

  /** Another stream, or other sound in the same one. */
  private changes(moment: PictureMoment, wantedMs: number): void {
    const isAgain = this.run.series !== null && this.startedOn === moment.part
    if (!isAgain) return this.startAt(moment, wantedMs)
    if (this.now() - this.startedAt >= START_SETTLES_MS) this.restart(moment, wantedMs)
  }

  private steer(moment: PictureMoment, wantedMs: number, isHere: boolean): void {
    const { audio } = this
    const { timeline } = this.run
    if (timeline === null) return
    const offMs = (audio.currentTime - timeline.at(wantedMs)) * 1000
    const sinceStartMs = this.now() - this.startedAt
    if (!this.hasBegun) {
      if (isHere && sinceStartMs >= START_MAX_MS) this.fail(TOO_SLOW)
      return
    }
    this.lead.began(offMs)
    const { means, isCorrecting } = this
    const next = steerSound({
      offMs,
      sinceStartMs,
      // One that is held back comes to where the sound is already.
      pictureRate: Math.max(1, moment.rate),
      isCorrecting,
      means,
      startIsLateMs: this.lead.lateMs(this.leadLeftMs(moment.part, wantedMs)),
    })
    if (next.restarts && isHere) return this.restart(moment, wantedMs)
    this.isCorrecting = next.isCorrecting
    if (audio.playbackRate !== next.rate) audio.playbackRate = next.rate
    if (!this.isPlaying) return this.fixer.sees(null)
    this.offMs = Math.round(offMs - this.delay.behindMs)
    const nextOffMs = (audio.currentTime - timeline.nextAt(wantedMs)) * 1000
    // A playhead that stands is not brought on by leaving frames out: what follows a hole would go.
    this.fixer.sees(means === 'frames' && this.hasMoved ? nextOffMs : null)
  }

  private restart(moment: PictureMoment, wantedMs: number): void {
    if (!this.limit.allows(this.now())) return this.fail(TOO_SLOW)
    this.restartCount += 1
    this.startAt(moment, wantedMs)
  }

  private startAt({ part, isRecorded }: PictureMoment, wantedMs: number): void {
    const due = this.frames.dueAt(part, wantedMs)
    if (due === null) return
    const leadMs = this.lead.forStart(this.leadLeftMs(part, wantedMs))
    const later = this.frames.dueAt(part, wantedMs + leadMs)
    const first = later?.series === due.series ? later : due
    if (this.run.series !== null) this.reopen()
    this.startedAt = this.now()
    this.startedOn = part
    this.isOfRecording = isRecorded === true
    this.hasBegun = false
    this.run.start(first)
    for (const frame of this.frames.from(first)) this.run.add(frame, this.wantedMsOf(part))
  }

  /** So far ahead of that moment a start can be: one frame is needed there. */
  private leadLeftMs(part: PicturePart, timeMs: number): number {
    const last = this.frames.dueAt(part, timeMs)
    const leftMs = this.frames.leftMs(part, timeMs)
    return last === null || leftMs === null ? 0 : leftMs - frameMsOf(last)
  }

  /** The picture stands: its sound is over, and starts again with it. */
  private stopsWithIt(): void {
    this.stalls.excuses()
    if (this.run.series === null) return
    this.reopen()
  }

  /** How late the sound is, and how much later the picture had to be for it. */
  private measures({ part, timeMs, rate }: PictureMoment): void {
    const now = this.now()
    if (rate < 1) this.delay.gained((now - this.measuredAt) * (1 - rate))
    this.measuredAt = now
    const leftMs = this.frames.leftMs(part, timeMs)
    if (leftMs === null) return
    this.delay.note(now, leftMs)
    const wishMs = rate === 1 ? this.delay.wishMs(now) : null
    if (wishMs !== null) this.events.late(wishMs)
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
    this.hasMoved = isMoving
    this.stalls.hears(isMoving, this.now())
    if (isMoving) {
      this.movedAt = this.now()
      this.hasBegun = true
    } else if (!this.isPlaying) this.movedAt = null
    if (wasPlaying !== (this.movedAt !== null)) this.events.heard(!wasPlaying)
  }
}

/** What should be between the two and is not there, in ms. 0: nothing, or too little to tell. */
function holeBetween(before: SoundFrame, frame: SoundFrame): number {
  const missingMs = frame.timeMs - before.timeMs - frameMsOf(frame)
  return before.series === frame.series && missingMs > BADLY_TIMED_MS ? missingMs : 0
}
