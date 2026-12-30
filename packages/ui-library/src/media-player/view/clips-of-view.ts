/**
 * The way of a view between its camera and a clip. A clip has a stream of its own, and its own axis: the
 * commands of the camera's timeline lead out of it, and never into it.
 */
import type { PictureOrigin } from '../sink'
import type { ClipHost } from './clip-host'
import type { ClipAsked, ClipCommands } from './clip-news'
import { positionOf } from './timeline-asks'
import type { SystemLimit } from './reasons'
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
  /** A clip is left, and the page has not heard it yet. */
  readonly comesBack: () => void
  /** It heard that, and now that the view waits for a picture of the camera. */
  readonly waitsForCamera: () => void
  /** The live picture is opened, for a person. */
  readonly opensLive: () => void
}

const NO_CLIP = 'no-clip'

export class ClipsOfView implements ClipCommands {
  /** Also one that is over: its last picture stands, and nothing takes its place by itself. */
  private shownClip: ViewClip | null = null
  /** From the wish for a clip until the way back begins, also while one clip gives way to another. */
  private isAway = false
  /** Asked for before the view was started. */
  private first: ClipAsked | null = null
  /** An `open` of a clip was sent to the hub. */
  private wasAsked = false
  /**
   * Counts what the page asks to be shown. It may ask in the middle of a change, from whatever it is
   * told: then its newest wish was done already, and the change that told it goes no further. A clip that
   * was never begun is not told as over: that would be taken for the end of the newer one.
   */
  private wishes = 0
  private isClosed = false

  constructor(private readonly input: ClipsOfViewInput) {}

  get current(): ViewClip | null {
    return this.shownClip
  }

  get isShown(): boolean {
    return this.isAway || this.first !== null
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
    if (isAsked) void clip?.open()
    else clip?.refuses('not-asked')
    return true
  }

  /** The view cannot be shown here, and was not started. @returns whether it was to begin with a clip. */
  cannotStart(limit: SystemLimit): boolean {
    const { first } = this
    if (first === null) return false
    this.first = null
    new ViewClip(first, this.input.host).cannot(limit)
    return true
  }

  close(): void {
    this.wishes += 1
    this.isClosed = true
    this.first = null
    this.shownClip?.close()
  }

  // ── What a person asks of a clip ──────────────────────────────────────────

  open(clip: ClipAsked): void {
    if (this.input.isRunning()) void this.takesPlace(clip)?.open()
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
      if (this.leadsTo(atMs)) this.input.timeline.seek(atMs)
    },
    scrubStart: (dragId) => {
      if (this.leadsTo(0)) this.input.timeline.scrubStart(dragId)
    },
    scrubTo: (atMs, hint) =>
      this.isShown ? this.refusesOfCamera('scrubTo') : this.input.timeline.scrubTo(atMs, hint),
    scrubCommit: (atMs, dragId) => {
      if (this.leadsTo(atMs)) this.input.timeline.scrubCommit(atMs, dragId)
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
      this.wishes += 1
      if (!this.isShown) return timeline.goLive()
      if (!this.goesBack()) return
      return isLive() ? opensLive() : timeline.goLive()
    },
    warm: (atMs) => (this.isShown ? undefined : this.input.timeline.warm(atMs)),
  }

  /**
   * What the camera's timeline refuses without the hub leaves the clip where it is.
   * @returns whether the timeline is to hear of it.
   */
  private leadsTo(atMs: number): boolean {
    const isServed = this.input.host.isServed('recorded') !== false
    if (!isServed || positionOf(atMs) === null) return true
    this.wishes += 1
    return !this.isShown || this.goesBack()
  }

  /** Of whatever is shown. @returns `null`: the page wants something else by now. */
  private takesPlace(clip: ClipAsked): ViewClip | null {
    this.wishes += 1
    const { wishes } = this
    this.first = null
    this.isAway = true
    this.takesOff()?.leaves()
    if (wishes !== this.wishes) return null
    const shown = new ViewClip(clip, this.input.host)
    this.shownClip = shown
    this.input.leavesCamera()
    // One that was left meanwhile opens nothing.
    return shown
  }

  /** @returns `false`: the page wants something else by now. */
  private goesBack(): boolean {
    const { wishes } = this
    this.first = null
    this.isAway = false
    const clip = this.takesOff()
    this.input.comesBack()
    clip?.leaves()
    if (this.isShown || this.isClosed) return false
    this.input.waitsForCamera()
    return wishes === this.wishes
  }

  private takesOff(): ViewClip | null {
    const { shownClip } = this
    this.wasAsked = this.hasAskedHub
    this.shownClip = null
    return shownClip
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
