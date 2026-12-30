/**
 * The timeline of one clip. It is that of a recording, on the axis of the clip, with two differences. A
 * clip that its camera streams cannot do everything. What the hub said of it is refused here; an older
 * hub says it only when it is asked, and then what was shown goes on as if nothing had been asked. And
 * it is never opened again from here.
 */
import type { Joins, PicturePart } from '../sink'
import type { ClipAllows, ClipAsked } from './clip-news'
import { isDenied } from './reasons'
import { isServedSpeed, positionOf } from './timeline-asks'
import { UNSUPPORTED } from './timeline-gate'
import type { Said, TimelineStream, ViewTimelineInput } from './timeline-input'
import type { ScrubHint, ViewStart } from './timeline-news'
import type { Awaited } from './timeline-parts'
import { ViewTimeline } from './view-timeline'

/** The hub gives up a source that sends nothing after 15 s, and says so: it comes first. */
export const CLIP_FROZEN_MS = 20_000
/** So much of what was shown the hub keeps, as long as it took to see it: that may still be there. */
const HUB_KEEPS_MS = 3_000

const OF_A_PLACE: ReadonlySet<string> = new Set(['seek', 'scrubCommit'])

/** What goes on when a command is refused. */
interface Before {
  readonly isPaused: boolean
  readonly isStopped: boolean
  readonly hasEnded: boolean
  readonly atMs: number
}

/** A position that was asked for before the newest one, and has no answer yet. */
interface Pending {
  readonly awaited: Awaited
  readonly atMs: number
}

export interface ClipTimelineInput extends Omit<ViewTimelineInput, 'start'> {
  readonly clip: ClipAsked
  /** It plays at another speed, or at less than was asked. */
  readonly tellRate: (rate: number) => void
}

export class ClipTimeline extends ViewTimeline {
  protected override readonly frozenMs: number = CLIP_FROZEN_MS
  // From there on nothing before the last keyframe is left of a streamed clip.
  protected override readonly isPlaceFirst: boolean = true
  private readonly clip: ClipAsked
  private readonly tellRate: (rate: number) => void
  /** As the hub said it. */
  private allows: ClipAllows = {}
  private toldRate = 1
  private before: Before | null = null
  private pending: readonly Pending[] = []
  /** The hub reached this one, and its pictures were not taken: a newer command was on its way. */
  private missed: Pending | null = null
  /** The hub has sent everything up to the last picture. */
  private isAllHere = false
  /** Sent there to go on as before, and by nobody. */
  private isGoingBack = false
  /** The hub stands, and may refuse the way back: it hears of a `resume` when it said which. */
  private isResumeHeld = false
  private canDrag = true
  private canStepBack = true

  constructor({ clip, tellRate, ...input }: ClipTimelineInput) {
    super({ ...input, start: { kind: 'recorded', atMs: clip.offsetMs ?? 0 } })
    this.clip = clip
    this.tellRate = tellRate
  }

  override get start(): ViewStart {
    return { ...this.clip, kind: 'clip', offsetMs: this.drag?.atMs ?? this.position }
  }

  /** Where it is, or was sent to. */
  get offsetMs(): number {
    return this.drag?.atMs ?? this.atMs
  }

  // ── What a person asks ────────────────────────────────────────────────────

  override opened(): void {
    // Else it would leave out what came until now, and what is on the way.
    const isPlaced = this.rate === this.servedRate || this.drag !== null
    return isPlaced ? super.opened() : this.goesTo('seek', this.atMs, 'open')
  }

  override seek(atMs: number): void {
    if (this.isOutOfReach(atMs)) return this.voice.refuse('seek', UNSUPPORTED)
    this.remembers()
    this.holdsResume(atMs)
    super.seek(atMs)
  }

  override scrubStart(dragId?: string): void {
    if (!this.mayDrag) return this.voice.refuse('scrubStart', UNSUPPORTED)
    if (this.drag === null) this.remembers()
    super.scrubStart(dragId)
  }

  override scrubTo(atMs: number, hint?: ScrubHint): void {
    // The refusal of its start said it all.
    if (this.drag === null && !this.mayDrag) return
    super.scrubTo(atMs, hint)
  }

  override scrubCommit(atMs: number, dragId?: string): void {
    if (this.drag === null) {
      if (this.isOutOfReach(atMs)) return this.voice.refuse('scrubCommit', UNSUPPORTED)
      this.remembers()
      this.holdsResume(atMs)
    }
    super.scrubCommit(atMs, dragId)
  }

  override setRate(rate: number): void {
    const fastest = this.allows.rates?.at(-1) ?? Infinity
    const served = isServedSpeed(rate) ? Math.min(rate, fastest) : rate
    // Nothing changes, and the answer is due all the same.
    if (served !== rate && served === this.servedRate) this.tellsRate(served)
    this.remembers()
    super.setRate(served)
  }

  override pause(): void {
    super.pause()
    this.isNowPaused(true)
  }

  override resume(): void {
    if (this.playsWhatIsHere()) return
    const { awaited, isPaused, isResumeHeld } = this
    const isOpen = this.stream?.isOpened === true
    this.remembers()
    if (awaited !== null && isPaused && !isResumeHeld && isOpen && this.drag === null) {
      // It may be there already, and further than what is shown.
      this.isPaused = false
      this.goesTo('seek', this.position, awaited.isQuiet === true ? 'resume' : awaited.command)
    } else if (isResumeHeld) {
      this.isPaused = false
      this.say()
    } else super.resume()
    if (awaited !== null) this.isNowPaused(false)
  }

  override step(dir: 1 | -1, stepId?: string): void {
    if (dir === -1 && !this.canStepBack) {
      this.voice.refuse('step', UNSUPPORTED)
      return this.voice.step({ stepId: stepId ?? null }, false)
    }
    if (!this.steps.isWaiting) this.remembers()
    super.step(dir, stepId)
  }

  // ── What the hub says ─────────────────────────────────────────────────────

  /** What the clip can do. */
  knows({ seekBack, drag, rates }: ClipAllows): void {
    this.allows = { seekBack, drag, rates }
  }

  override begins(stream: TimelineStream, run: Said<'run'>, part: PicturePart): void {
    super.begins(stream, run, part)
    if (stream !== this.stream) return
    const { rate, cmd } = run
    const isLess = this.pace.rateAnswered(cmd, rate) && rate < this.rate
    // Else the next stretch would be asked for at the speed there is not.
    if (isLess) this.rate = rate
    if (isLess || rate !== this.toldRate) this.tellsRate(rate)
  }

  override joins(stream: TimelineStream, run: Said<'run'>): Joins | null {
    const joins = super.joins(stream, run)
    if (joins === null) {
      const { cmd } = run
      const reached = this.pending.find(({ awaited }) => awaited.cmd === (cmd ?? null))
      this.missed = reached ?? this.missed
      this.pending = this.pending.filter((one) => one !== reached)
      return null
    }
    this.pending = []
    this.missed = null
    this.isGoingBack = false
    this.isAllHere = false
    this.letsResume()
    return joins
  }

  override ends(word: Said<'ended'>): boolean {
    if (word.reason !== 'clip-end') return false
    this.isAllHere = true
    return super.ends({ ...word, reason: 'recording-end' })
  }

  /** Its bar goes to the end, and not to the last quarter of a second. */
  protected override isAtEnd(): void {
    if (this.shownMs !== null) this.voice.isAt(this.shownMs, true)
    super.isAtEnd()
  }

  override refused(word: Said<'refused'>): void {
    const { command, reason, cmd } = word
    const isOld = this.questions.isOld(cmd)
    // The hub ends the stream next, and the page has to know why.
    if (isDenied(reason)) return this.voice.refuse(command, reason)
    if (isOld) this.pending = this.pending.filter(({ awaited }) => awaited.cmd !== cmd)
    if (reason !== UNSUPPORTED || command === 'setRate') {
      // Its answer is this one: no picture comes that would let the `resume` go.
      if (!isOld && OF_A_PLACE.has(command)) this.isResumeHeld = false
      return super.refused(word)
    }
    switch (command) {
      case 'scrubStart':
        return this.dragRefused()
      case 'step':
        return this.stepRefused(cmd)
      case 'seek':
      case 'scrubCommit':
      case 'resume':
        return isOld ? undefined : this.positionRefused(command, cmd)
      default:
    }
  }

  /** @param atMs where a person goes to. What lies behind the picture on the screen may be gone. */
  private holdsResume(atMs: number): void {
    const { seekBack } = this.allows
    const mayBeRefused = seekBack !== true && this.shownMs !== null && atMs < this.shownMs
    this.isResumeHeld = this.isPaused && mayBeRefused
  }

  private get mayDrag(): boolean {
    return this.allows.drag ?? this.canDrag
  }

  /** The hub said that it cannot go back, and that is further than it may have by chance. */
  private isOutOfReach(atMs: number): boolean {
    if (this.allows.seekBack !== false || positionOf(atMs) === null) return false
    if (this.isAllHere) return true
    const keptMs = HUB_KEEPS_MS * Math.max(1, this.servedRate)
    return this.shownMs !== null && atMs < this.shownMs - keptMs
  }

  private tellsRate(rate: number): void {
    this.toldRate = rate
    this.tellRate(rate)
  }

  private letsResume(): void {
    if (!this.isResumeHeld) return
    this.isResumeHeld = false
    this.fitsPause()
  }

  protected override fitsPause(): void {
    if (!this.isResumeHeld) super.fitsPause()
  }

  private positionRefused(command: string, cmd: number | undefined): void {
    // On the way back to the picture that is shown, before a step.
    if (this.steps.has(cmd)) return this.stepRefused(cmd)
    const { awaited } = this
    // One that only brought the hub in line with the view.
    if (awaited === null || awaited.cmd !== cmd) return
    // Nobody asked for that one: it was the way back, and there is none.
    if (this.isGoingBack) return this.standsStill()
    // At a high speed the hub may be further than it keeps. It resumed all the same, from where it is.
    if (awaited.command === 'resume' && command !== 'resume' && !this.isAllHere) {
      return this.questions.isRefused({ cmd: (cmd ?? 0) + 1, command: 'resume' })
    }
    // The speed was refused already.
    if (awaited.isQuiet !== true)
      this.voice.refuse(command === 'resume' ? command : awaited.command, UNSUPPORTED)
    this.goesOnAsIfNothing()
  }

  private stepRefused(cmd: number | undefined): void {
    // More than one is refused at the end of a clip, and the first says it.
    if (!this.steps.has(cmd)) return
    // A step forward is refused only there, and neither goes back.
    this.canStepBack = false
    const wasPlaying = this.before?.isPaused === false && !this.before.hasEnded
    const hadEnded = this.before?.hasEnded === true
    this.voice.refuse('step', UNSUPPORTED)
    this.questions.isRefused(null)
    this.steps.forget()
    this.hasEnded = hadEnded
    if (this.isAllHere) this.isAhead = true
    if (wasPlaying) this.resume()
    this.say()
  }

  private dragRefused(): void {
    this.canDrag = false
    if (this.drag === null) return
    this.finger.forget()
    this.drag = null
    this.voice.refuse('scrubStart', UNSUPPORTED)
    this.goesOnAsIfNothing()
  }

  // ── As it was before ──────────────────────────────────────────────────────

  /** Called before a command that may be refused. */
  private remembers(): void {
    this.isGoingBack = false
    const { awaited, isPaused, isStopped, hasEnded, atMs } = this
    const isWaiting = awaited !== null && awaited.isAnswered !== true
    if (!isWaiting || this.before === null) {
      this.before = { isPaused, isStopped, hasEnded, atMs }
      this.pending = []
    }
    if (isWaiting && awaited.cmd !== null) this.pending = [...this.pending, { awaited, atMs }]
  }

  /** A person changed it while another command was under way. */
  private isNowPaused(isPaused: boolean): void {
    if (this.before !== null) this.before = { ...this.before, isPaused }
  }

  private goesOnAsIfNothing(): void {
    const { before, missed } = this
    this.isResumeHeld = false
    const waiting = this.pending.at(-1)
    this.questions.isRefused(waiting?.awaited ?? null)
    if (waiting !== undefined) {
      // The hub still looks for the one before.
      this.pending = this.pending.slice(0, -1)
      this.atMs = waiting.atMs
      return this.say()
    }
    this.missed = null
    if (missed !== null) return this.goesBackTo(missed.atMs, missed.awaited.command)
    this.isStopped = before?.isStopped === true
    this.hasEnded = before?.hasEnded === true
    this.isPaused = before?.isPaused === true
    // Nothing of it was on the screen, and its first picture passed by under the finger.
    if (this.shownMs === null) return this.goesBackTo(before?.atMs ?? 0, 'open')
    this.atMs = this.shownMs
    this.isAhead = this.isPaused
    const isMoving = !this.isPaused && !this.isStopped && !this.hasEnded
    // The hub began another run by itself, and that one was not taken.
    if (isMoving && this.isMissingRun) return this.goesBackTo(this.position, 'seek')
    this.input.sink()?.plays(isMoving)
    this.fitsPause()
    this.endsAgain()
    this.say()
  }

  private goesBackTo(atMs: number, command: string): void {
    this.isGoingBack = true
    this.goesTo('seek', atMs, command)
  }

  private standsStill(): void {
    this.questions.isRefused(null)
    this.isGoingBack = false
    this.atMs = this.shownMs ?? this.atMs
    this.isStopped = true
    this.input.sink()?.plays(false)
    this.say()
  }

  /**
   * The rest of the clip is here already, and a clip that has ended there takes no position any more: it
   * plays without the hub. @returns whether it does.
   */
  private playsWhatIsHere(): boolean {
    const isBetween = this.drag !== null || this.awaited !== null || this.steps.isWaiting
    const isHere = this.isAllHere && this.isAhead && !this.expected.isAllDrawn
    if (!this.isPaused || !isHere || isBetween || this.rate !== this.servedRate) return false
    this.isPaused = false
    this.isAhead = false
    this.input.sink()?.plays(true)
    this.endsAgain()
    this.say()
    return true
  }

  /** Its end was told, and the last picture is not on the screen. */
  private endsAgain(): void {
    if (!this.isAllHere || this.hasEnded) return
    super.ends({ reason: 'recording-end', fallback: false })
  }
}
