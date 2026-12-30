/**
 * The way of a view between its camera and a clip. A clip has a stream of its own, and its own axis: the
 * commands of the camera's timeline lead out of it, and never into it.
 */
import type { PictureOrigin } from '../sink'
import type { ClipHost } from './clip-host'
import type { ClipAsked, ClipCommands } from './clip-news'
import { positionOf } from './timeline-asks'
import type { ScrubHint, TimelineCommands, TimelineNews } from './timeline-news'
import { UNSUPPORTED } from './timeline-gate'
import { ViewClip } from './view-clip'

export interface ClipsOfViewInput {
  readonly host: ClipHost
  /** Of the camera. */
  readonly timeline: TimelineCommands
  readonly tellTimeline: (news: TimelineNews) => void
  /** The camera's timeline is live, whatever is on the screen. */
  readonly isLive: () => boolean
  /** The view was started, and is not closed. */
  readonly isRunning: () => boolean
  /** Nothing of the camera is shown or waited for any more. */
  readonly leavesCamera: () => void
  /** A clip was left: the view waits for a picture of the camera. */
  readonly comesBack: () => void
  /** The live picture is opened, for a person. */
  readonly opensLive: () => void
}

const NO_CLIP = 'no-clip'

export class ClipsOfView implements ClipCommands {
  /** Also one that is over: its last picture stands, and nothing takes its place by itself. */
  private shownClip: ViewClip | null = null
  /** Asked for before the view was started. */
  private first: ClipAsked | null = null
  /** An `open` of a clip was sent to the hub. */
  private wasAsked = false

  constructor(private readonly input: ClipsOfViewInput) {}

  get current(): ViewClip | null {
    return this.shownClip
  }

  get isShown(): boolean {
    return this.shownClip !== null || this.first !== null
  }

  get hasAskedHub(): boolean {
    return this.wasAsked || this.shownClip?.isAsked === true
  }

  /** The view starts there, when it does. */
  startsWith(clip: ClipAsked): void {
    this.first = clip
  }

  /** The view is started. @returns whether it begins with a clip. */
  starts(isAsked: boolean): boolean {
    const { first } = this
    if (first === null) return false
    this.first = null
    const clip = this.takesPlace(first)
    if (isAsked) void clip.open()
    else clip.refuses('not-asked')
    return true
  }

  close(): void {
    this.first = null
    this.shownClip?.close()
  }

  // ── What a person asks of a clip ──────────────────────────────────────────

  open(clip: ClipAsked): void {
    if (this.input.isRunning()) void this.takesPlace(clip).open()
    else this.first = clip
  }

  seek(offsetMs: number): void {
    this.of('seek')?.seek(offsetMs)
  }

  scrubStart(dragId?: string): void {
    this.of('scrubStart')?.scrubStart(dragId)
  }

  scrubTo(offsetMs: number, hint?: ScrubHint): void {
    this.of('scrubTo')?.scrubTo(offsetMs, hint)
  }

  scrubCommit(offsetMs: number, dragId?: string): void {
    this.of('scrubCommit')?.scrubCommit(offsetMs, dragId)
  }

  setRate(rate: number): void {
    this.of('setRate')?.setRate(rate)
  }

  pause(): void {
    this.of('pause')?.pause()
  }

  resume(): void {
    this.of('resume')?.resume()
  }

  step(dir: 1 | -1, stepId?: string): void {
    const timeline = this.of('step')
    if (timeline !== null) return timeline.step(dir, stepId)
    this.input.host.events.clip({ kind: 'step', stepId: stepId ?? null, isDrawn: false })
  }

  // ── What the screen says ──────────────────────────────────────────────────

  /** @returns whether it was of a clip, and of nothing else. */
  drawn(picture: PictureOrigin): boolean {
    this.shownClip?.drawn(picture)
    return this.shownClip !== null
  }

  // ── The camera's timeline, while a clip may be shown ──────────────────────

  readonly timeline: TimelineCommands = {
    seek: (atMs) => {
      this.leavesFor(atMs)
      this.input.timeline.seek(atMs)
    },
    scrubStart: (dragId) => {
      this.leavesFor(0)
      this.input.timeline.scrubStart(dragId)
    },
    scrubTo: (atMs, hint) =>
      this.isShown ? this.refusesOfCamera('scrubTo') : this.input.timeline.scrubTo(atMs, hint),
    scrubCommit: (atMs, dragId) => {
      this.leavesFor(atMs)
      this.input.timeline.scrubCommit(atMs, dragId)
    },
    setRate: (rate) =>
      this.isShown ? this.refusesOfCamera('setRate') : this.input.timeline.setRate(rate),
    pause: () => (this.isShown ? this.refusesOfCamera('pause') : this.input.timeline.pause()),
    resume: () => (this.isShown ? this.refusesOfCamera('resume') : this.input.timeline.resume()),
    step: (dir, stepId) => {
      if (!this.isShown) return this.input.timeline.step(dir, stepId)
      this.refusesOfCamera('step')
      this.input.tellTimeline({ kind: 'step', stepId: stepId ?? null, isDrawn: false })
    },
    goLive: () => {
      const { timeline, isLive, opensLive } = this.input
      if (!this.isShown) return timeline.goLive()
      const wasLive = isLive()
      this.goesBack()
      return wasLive ? opensLive() : timeline.goLive()
    },
    warm: (atMs) => (this.isShown ? undefined : this.input.timeline.warm(atMs)),
  }

  /** What the camera's timeline refuses without the hub leaves the clip where it is. */
  private leavesFor(atMs: number): void {
    const isServed = this.input.host.isServed('recorded') !== false
    if (this.isShown && isServed && positionOf(atMs) !== null) this.goesBack()
  }

  /** Of whatever is shown. */
  private takesPlace(clip: ClipAsked): ViewClip {
    this.leaves()
    const shown = new ViewClip(clip, this.input.host)
    this.shownClip = shown
    this.input.leavesCamera()
    return shown
  }

  private goesBack(): void {
    this.first = null
    this.leaves()
    this.input.comesBack()
  }

  private leaves(): void {
    const { shownClip } = this
    this.wasAsked = this.hasAskedHub
    this.shownClip = null
    shownClip?.leaves()
  }

  private refusesOfCamera(command: string): void {
    this.input.tellTimeline({ kind: 'refused', command, reason: UNSUPPORTED })
  }

  private of(command: string): Omit<ClipCommands, 'open'> | null {
    const { shownClip } = this
    if (shownClip !== null && !shownClip.isOver) return shownClip.timeline
    this.input.host.events.clip({ kind: 'refused', command, reason: NO_CLIP })
    return null
  }
}
