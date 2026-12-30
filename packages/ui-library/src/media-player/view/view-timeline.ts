/**
 * The timeline of a view: live or a recording, where, how fast, or standing. It holds what the person
 * asked for last, sends it to the stream there is, and brings a new stream to the same place. What the
 * hub answers to an older command is thrown away. No answer to one ends the view: it is told, and the
 * picture stays.
 */
import type { HubMessage } from '@dominevo/types/media-protocol'
import type { StreamCommand } from '../connection'
import type { Joins, PictureOrigin, PicturePart } from '../sink'
import { ExpectedPictures } from './expected-pictures'
import { FingerPace } from './finger-pace'
import { HubPace } from './hub-pace'
import { HubQuestions } from './hub-questions'
import { StepsAsked } from './steps-asked'
import { type AskedPosition, gestureOf, isServedSpeed, positionOf, returnTo } from './timeline-asks'
import { BAD, TimelineGate, UNSUPPORTED } from './timeline-gate'
import type { ArrivedPicture, TimelineStream, ViewTimelineInput } from './timeline-input'
import type {
  CameraStart,
  ScrubHint,
  TimelineCommands,
  TimelineState,
  ViewStart,
} from './timeline-news'
import {
  type Drag,
  type Finger,
  type Awaited,
  type LeftRecording,
  type Run,
  stateOf,
} from './timeline-parts'
import { TimelineVoice } from './timeline-voice'

type Said<T extends HubMessage['t']> = Omit<Extract<HubMessage, { t: T }>, 't' | 'stream'>

/** A picture that is here, and was never drawn: the end is told all the same. */
const END_LATE_MS = 1_000
/** A slow disk or link takes its time; after this nothing comes by itself. */
export const RECORDING_FROZEN_MS = 15_000
const OF_A_RECORDING: ReadonlySet<string> = new Set(['seek', 'scrubCommit', 'resume', 'setRate'])

export class ViewTimeline implements TimelineCommands {
  private wants: CameraStart['kind']
  /** Where the view is, or was sent to. */
  protected atMs: number
  /** The hub does a speed and a `resume` at once, where it is: the position goes before them. */
  protected readonly isPlaceFirst: boolean = false
  protected readonly frozenMs: number = RECORDING_FROZEN_MS
  protected isPaused = false
  protected rate = 1
  /** Of the pictures that come. */
  protected servedRate = 1
  protected drag: Drag | null = null
  protected stream: TimelineStream | null = null
  protected readonly questions: HubQuestions = new HubQuestions()
  private left: LeftRecording | null = null
  private isHubLooking = false
  /** It said so since `goLive`: the recording is over there. */
  private isLookingForLive = false
  /** Else it is live again because the hub refused to leave. */
  private isGoLiveSent = false
  /** What the hub shows, also when it is not wanted here. */
  protected hubShows: CameraStart['kind']
  private run: Run | null = null
  /** The hub sends pictures of a recording that are not taken. */
  protected isMissingRun = false
  protected readonly expected: ExpectedPictures
  /** The moment of the recorded picture on the screen. `null`: there is none. */
  protected shownMs: number | null = null
  /** The hub is further than the picture on the screen: what it sent since the pause is not shown. */
  protected isAhead = false
  /** After a gap or a refusal the hub stands, without a pause. */
  protected isStopped = false
  private isStarving = false
  protected hasEnded = false
  private endTimer: ReturnType<typeof setTimeout> | null = null
  private isStrayFingerSaid = false
  /** No stream is tried any more, until a person asks. */
  private isGivenUp = false
  protected readonly voice: TimelineVoice
  private readonly gate: TimelineGate
  protected readonly steps: StepsAsked
  private readonly pace: HubPace
  protected readonly finger: FingerPace<Finger>
  private isOver = false

  constructor(protected readonly input: ViewTimelineInput) {
    const { start } = input
    this.wants = start.kind
    this.hubShows = start.kind
    this.atMs = start.kind === 'recorded' ? (positionOf(start.atMs) ?? 0) : 0
    this.voice = new TimelineVoice(input)
    this.gate = new TimelineGate({
      voice: this.voice,
      isServed: () => input.isServed(),
      isRecorded: () => this.isRecorded,
      isOver: () => this.isOver,
    })
    this.expected = new ExpectedPictures((step, isDrawn) => this.voice.step(step, isDrawn))
    this.steps = new StepsAsked((stepId, isDrawn) => this.voice.step({ stepId }, isDrawn))
    this.pace = new HubPace(
      () => this.questions.next(),
      (command) => this.send(command),
    )
    this.finger = new FingerPace((at) => this.sendFinger(at), input.nextFrame)
  }

  /** Where a new stream begins. */
  get start(): ViewStart {
    const isUndecided = this.drag?.atMs === null && this.hubShows === 'live'
    if (this.wants === 'live' || isUndecided) return { kind: 'live' }
    return { kind: 'recorded', atMs: this.drag?.atMs ?? this.position }
  }

  get isRecorded(): boolean {
    return this.wants === 'recorded'
  }

  /** The rules of a live picture hold. */
  get isLive(): boolean {
    return this.wants === 'live' && this.awaited === null
  }

  /** The hub has left its live pictures, and looks for them again. */
  get isGoingLive(): boolean {
    return this.wants === 'live' && this.awaited !== null && this.hubShows === 'recorded'
  }

  /** A picture was asked for, and the hub has not said that there is none. */
  get isWaiting(): boolean {
    if (this.wants === 'live') return !this.isLiveDrawn
    const { drag } = this
    if (drag !== null) return drag.atMs !== null && !drag.isDrawn && !drag.hasNothing
    return this.awaited !== null && this.endTimer === null
  }

  // ── What a person asks ────────────────────────────────────────────────────

  seek(atMs: number): void {
    const at = this.gate.positionFor('seek', atMs)
    if (at === null) return
    // The hub keeps a pause over a seek.
    this.isPaused = false
    this.goesTo('seek', at, 'seek')
  }

  scrubStart(dragId?: string): void {
    if (this.gate.refuses('scrubStart') || this.drag !== null) return
    this.leavesLive()
    this.overtakes()
    this.questions.awaited = null
    this.isStrayFingerSaid = false
    const id = gestureOf(dragId)
    this.drag = { id, atMs: null, isDrawn: false, hasNothing: false, refused: new Set() }
    this.input.sink()?.plays(false)
    this.sendDragStart(this.drag)
    this.say()
  }

  scrubTo(atMs: number, hint?: ScrubHint): void {
    const { drag } = this
    if (drag === null) {
      if (!this.isStrayFingerSaid && !this.isOver) this.voice.refuse('scrubTo', BAD)
      this.isStrayFingerSaid = true
      return
    }
    const at = this.gate.positionFor('scrubTo', atMs)
    if (at === null) return
    const isFirst = drag.atMs === null
    drag.atMs = at
    // A camera that is still being opened, or woken, is not waited for.
    if (isFirst && this.stream?.isOpened !== true) this.input.reopens()
    else this.finger.take({ atMs: at, hint })
    this.say()
  }

  scrubCommit(atMs: number, dragId?: string): void {
    const at = this.gate.positionFor('scrubCommit', atMs)
    if (at === null) return
    const id = gestureOf(dragId) ?? this.drag?.id
    this.goesTo('scrubCommit', at, 'scrubCommit', id)
  }

  setRate(rate: number): void {
    if (this.gate.refusesOnLive('setRate')) return
    if (!isServedSpeed(rate)) return this.voice.refuse('setRate', rate < 0 ? UNSUPPORTED : BAD)
    if (rate === this.rate) return
    this.rate = rate
    if (!this.isPlaceFirst) this.sendRate()
    const isMoving = this.state === 'playing' && this.shownMs !== null
    if (isMoving && this.stream?.isOpened === true) this.goesOnFromHere()
    this.sendRate()
  }

  pause(): void {
    if (this.gate.refusesOnLive('pause') || this.isPaused) return
    this.stands()
    this.say()
  }

  resume(): void {
    if (this.gate.refusesOnLive('resume')) return
    if (!this.isPaused && !this.isStopped && !this.hasEnded) return
    this.isPaused = false
    // It plays from the release on.
    if (this.drag !== null) return this.fitsPause()
    if (this.stream === null) {
      // Nothing was tried any more, or only later.
      this.isStopped = false
      this.hasEnded = false
      this.input.reopens()
      return this.say()
    }
    // The hub would go on from the last picture it sent, and with a step under way it would stand.
    const isElsewhere = this.isAhead && this.awaited === null
    if (isElsewhere || this.steps.isWaiting) return this.goesTo('seek', this.position, 'resume')
    if (this.awaited !== null && !this.questions.isUnanswered) this.input.sink()?.plays(true)
    this.isStopped = false
    this.hasEnded = false
    const cmd = this.questions.next()
    this.questions.awaited ??= { cmd, command: 'resume' }
    this.send({ t: 'resume', cmd })
    this.say()
  }

  step(dir: 1 | -1, stepId?: string): void {
    const id = gestureOf(stepId)
    const isRefused = this.drag !== null || !this.isRecorded || this.input.isServed() === false
    if (isRefused || this.isOver) {
      this.voice.refuse('step', UNSUPPORTED)
      return this.voice.step({ stepId: id ?? null }, false)
    }
    if (!this.isPaused) this.stands()
    if (this.stream?.isOpened !== true) {
      this.voice.step({ stepId: id ?? null }, false)
      return this.say()
    }
    if (this.isAhead && this.awaited === null) this.returns()
    this.hasEnded = false
    const cmd = this.questions.next()
    this.steps.add(cmd, id ?? null)
    this.send({ t: 'step', dir, cmd, ...(id === undefined ? {} : { stepId: id }) })
    this.say()
  }

  goLive(): void {
    if (this.isOver) return
    if (this.wants === 'live') return this.isGivenUp ? this.input.reopens() : undefined
    this.left = this.recordingNow
    this.isLookingForLive = false
    this.wants = 'live'
    this.overtakes()
    this.drag = null
    this.isPaused = false
    this.input.sink()?.plays(false)
    this.input.asksForLive()
    const { stream } = this
    this.asksForLive()
    if (stream?.isOpened === true) {
      // The live picture never stopped, and a hub that said so once does not say it again.
      if (this.hubShows === 'live' && this.isLiveDrawn) return this.returnsToLive()
    } else if (stream === null || stream.startsRecorded) this.input.reopens()
    this.say()
  }

  warm(atMs: number): void {
    const at = positionOf(atMs)
    if (at !== null && this.input.isServed() !== false) this.send({ t: 'warm', atMs: at })
  }

  // ── The streams of the view ───────────────────────────────────────────────

  /** A new stream is about to be opened from `start`. */
  opensOn(stream: TimelineStream): void {
    const { awaited } = this
    const { kind } = this.start
    this.lost()
    this.isGivenUp = false
    this.stream = stream
    this.run = null
    this.isMissingRun = false
    this.hubShows = kind === 'live' ? 'live' : 'recorded'
    this.isHubLooking = false
    this.pace.isNew()
    this.hasEnded = false
    this.isStopped = false
    const isAwaited = this.isRecorded ? this.drag === null : awaited !== null
    const command = this.isRecorded ? 'open' : 'goLive'
    this.questions.isNew(isAwaited ? { cmd: null, command } : null)
    // A live view says `live` with its first picture.
    if (!this.isLive) this.say()
  }

  /** The same stream asks once more, on another number: what was sent before its answer is lost. */
  opensAgain(stream: TimelineStream): void {
    if (stream === this.stream) this.opensOn(stream)
  }

  /** The live picture comes from another stream, which is on the screen already. */
  goesOnWith(stream: TimelineStream): void {
    const { part } = stream.feed
    this.stream = stream
    this.run = { part, source: 'live', cmd: undefined, isAnswer: false, hasBegun: true }
    this.hubShows = 'live'
    this.pace.isNew()
    if (this.wants === 'live' && this.awaited !== null) this.returnsToLive()
  }

  /** Until the next one: where it was, and paused if it was. */
  lost(): void {
    this.stream = null
    this.steps.forget()
    this.expected.forget()
    this.stopWaitingForEnd()
    if (this.wants === 'recorded') this.say()
  }

  /** No stream shows it, and none is tried: the last picture stays. */
  cannotOpen(reason: string): void {
    this.isGivenUp = true
    if (this.wants === 'live') {
      if (this.awaited !== null) this.voice.refuse('goLive', reason)
      return
    }
    this.questions.awaited = null
    this.isStopped = true
    if (this.drag !== null) this.drag.hasNothing = true
    this.voice.refuse('open', reason)
    this.say()
  }

  /** The hub opened it: what is not in an `open` follows. */
  opened(): void {
    if (this.wants !== 'recorded') return
    this.sendRate()
    if (this.isPaused) {
      this.isAhead = true
      this.fitsPause()
    }
    const { drag } = this
    if (drag === null) return
    this.sendDragStart(drag)
    if (drag.atMs !== null) this.sendFinger({ atMs: drag.atMs, hint: undefined })
  }

  /** The view is over. What waits for its stream ends with that. */
  close(): void {
    this.finger.forget()
    this.voice.close()
    this.isOver = true
  }

  // ── What the hub says ─────────────────────────────────────────────────────

  /** @returns how its pictures join what is here; `null`: they answer an older command. */
  joins(stream: TimelineStream, { source, cmd }: Said<'run'>): Joins | null {
    // One beside the stream of the view is live, and has no part in this.
    if (stream !== this.stream) return 'now'
    this.hubShows = source === 'live' ? 'live' : 'recorded'
    // Whatever it answers: live pictures are what the hub shows until the next run.
    if (source === 'live') return 'now'
    if (this.wants === 'live' || this.questions.isOld(cmd)) {
      this.isMissingRun = true
      this.leftLive()
      return null
    }
    return this.questions.isAskedFor(cmd) ? 'now' : 'after'
  }

  /** @param part what its pictures belong to from here on. */
  begins(stream: TimelineStream, { source, cmd, rate }: Said<'run'>, part: PicturePart): void {
    if (stream !== this.stream) return
    const isAnswer = this.questions.isAskedFor(cmd)
    this.run = { part, cmd, isAnswer, hasBegun: false, source: this.hubShows }
    this.isMissingRun = false
    if (source === 'live') {
      // Nothing else is on its way: the hub went back although it refused what came after.
      const isAlone = this.wants === 'recorded' && this.awaited === null && this.drag === null
      return isAlone ? this.isAtLive() : undefined
    }
    this.questions.isAnswered(cmd)
    this.servedRate = rate
    this.stopWaitingForEnd()
    if (isAnswer) {
      this.isStopped = false
      this.hasEnded = false
    }
    this.input.sink()?.plays(!this.isPaused && !this.isStopped && this.drag === null)
  }

  /** @returns whether the playhead goes to it. */
  arrives(picture: ArrivedPicture): boolean {
    const { run } = this
    if (run === null || run.source === 'live') return false
    const { part, timeMs, burst } = picture
    this.expected.came(picture)
    if (burst) return false
    const isFirst = !run.hasBegun
    run.hasBegun = true
    const cmd = isFirst ? run.cmd : undefined
    const reaches = isFirst && this.drag === null ? this.questions.answeredBy(run.isAnswer) : null
    const isOfPosition = reaches !== null
    const mayBeStep = picture.still && this.drag === null && !isOfPosition
    const step = mayBeStep ? this.steps.answeredBy(cmd) : null
    if (step === null && !isOfPosition && !this.isWanted(run, picture.still, isFirst)) return false
    if (step !== null) this.isAhead = false
    this.expected.add({ part, timeMs, reaches, step })
    return true
  }

  /** The hub looks for a picture, or does not any more. It tells either once. */
  looks(isLooking: boolean): void {
    this.isHubLooking = isLooking
    if (this.wants === 'live' && isLooking) this.isLookingForLive = true
  }

  /** It says so once, and after a `pause` that is all it says. */
  hubStands(): void {
    this.questions.hubStands()
  }

  gap({ atMs, nextAtMs, cmd }: Said<'gap'>): void {
    this.hubShows = 'recorded'
    if (this.wants === 'live') return this.leftLive()
    if (this.questions.isOld(cmd)) return
    if (this.drag !== null) this.drag.hasNothing = true
    else {
      this.questions.isAnswered(cmd)
      this.questions.awaited = null
      this.steps.forget()
      this.isStopped = true
      this.isAhead = false
      this.atMs = atMs
      this.input.sink()?.plays(false)
    }
    this.voice.tell({ kind: 'gap', atMs, nextAtMs })
    this.say()
  }

  /** @returns `false`: it is the end of the stream, and not of the recording. */
  ends({ reason, cmd }: Said<'ended'>): boolean {
    if (reason !== 'recording-end') return false
    if (this.questions.isOld(cmd) || this.wants === 'live' || this.drag !== null) return true
    this.questions.isAnswered(cmd)
    const sink = this.input.sink()
    sink?.recordingEnds()
    // It comes after the last picture, which may not be on the screen yet.
    if (cmd !== undefined || this.expected.isEmpty || this.expected.isAllDrawn) this.isAtEnd()
    else {
      const waitMs = (sink?.bufferMs ?? 0) + END_LATE_MS
      this.endTimer = setTimeout(() => (this.isPaused ? undefined : this.isAtEnd()), waitMs)
    }
    return true
  }

  refused({ command, reason, codec, cmd }: Said<'refused'>): void {
    const canBeAsked = reason === 'codec-unasked' && codec !== undefined
    if (command === 'setProfile') {
      const answer = canBeAsked ? this.stream?.answers(codec) : 'known'
      if (answer === 'yes') return
      this.input.profileRefused()
      return this.voice.refuse(command, answer === 'no' ? 'codec-unsupported' : reason)
    }
    if (command === 'setRate' && reason === UNSUPPORTED) {
      if (this.pace.rateRefused(cmd, this.servedRate)) this.rate = this.servedRate
      return this.voice.refuse(command, reason)
    }
    if (command === 'pause' || (command === 'resume' && reason === UNSUPPORTED)) {
      return this.pace.pauseRefused(command, cmd, this.isRecorded ? this.isPaused : null)
    }
    if (this.questions.isOld(cmd)) return
    this.questions.isAnswered(cmd)
    // It was sent before the hub said that it stays live.
    const isOfRecording = OF_A_RECORDING.has(command)
    if (this.wants === 'live' && (isOfRecording || command === 'step')) return this.steps.forget()
    const answer = canBeAsked ? this.stream?.answers(codec) : 'known'
    const why = answer === 'no' ? 'codec-unsupported' : reason
    if (command === 'scrubStart' || command === 'scrubTo') {
      return answer === 'yes' ? this.dragsAgain() : this.fingerRefused(command, why)
    }
    if (command === 'step' || this.steps.has(cmd)) {
      this.voice.refuse('step', why)
      this.isRefused()
      return this.say()
    }
    if (!isOfRecording && command !== 'goLive') return this.voice.refuse(command, why)
    const { awaited } = this
    const asked = awaited !== null && awaited.cmd === cmd ? awaited.command : command
    if (answer === 'yes') return this.asksAgain(asked)
    this.voice.refuse(asked, why)
    if (command === 'goLive') this.staysRecorded()
    else this.isRefused()
    this.say()
  }

  // ── What the screen says ──────────────────────────────────────────────────

  drawn({ part, timeMs, capturedAtMs, role }: PictureOrigin): void {
    if (role === undefined) return this.liveDrawn(part)
    // At another speed a moment is no whole number, and the hub takes nothing else.
    const shownMs = Math.round(capturedAtMs ?? this.atMs)
    this.shownMs = shownMs
    if (this.wants === 'live') return
    const reached = this.expected.drawn(part, timeMs)
    // The old position goes on until the new one is here.
    const isReached = reached.length > 0
    if (!isReached && this.awaited !== null) return
    if (reached.some(({ reaches }) => reaches === this.awaited)) this.questions.awaited = null
    this.isStarving = false
    if (this.awaited === null && this.drag === null) this.atMs = shownMs
    if (capturedAtMs !== null) this.voice.isAt(shownMs, isReached)
    const { drag } = this
    if (drag !== null && !drag.isDrawn && isReached) {
      drag.isDrawn = true
      this.voice.tell({ kind: 'scrub-drawn', dragId: drag.id ?? null })
    }
    if (this.endTimer !== null && this.expected.isAllDrawn && !this.isPaused) return this.isAtEnd()
    this.say()
  }

  /** The recording should move, and does not. */
  standing(forMs: number): void {
    if (this.wants !== 'recorded' || (this.voice.state !== 'playing' && !this.isStarving)) return
    this.isStarving = true
    this.say()
    if (forMs >= this.frozenMs) this.input.isFrozen()
  }

  // ── The way there ─────────────────────────────────────────────────────────

  /** @param command as the person asked it, for what is told of it. */
  protected goesTo(t: AskedPosition, atMs: number, command: string, dragId?: string): void {
    this.leavesLive()
    this.overtakes()
    this.drag = null
    this.isAhead = false
    this.atMs = atMs
    // What was shown of a recording stands until then; a live picture goes on.
    this.input.sink()?.plays(false)
    // A hub that shows live pictures takes that only after the position.
    if (this.hubShows === 'recorded' && !this.isPlaceFirst) this.fitsPause()
    const cmd = this.questions.asks(command)
    const id = t === 'scrubCommit' && dragId !== undefined ? { dragId } : {}
    const { stream } = this
    // A stream that starts in a recording takes another position before it is open.
    if (stream !== null && (stream.isOpened || stream.startsRecorded)) {
      stream.send({ t, atMs, cmd, ...id })
      this.sendRate()
      this.fitsPause()
    } else this.input.reopens()
    this.say()
  }

  /** The hub said no only because it did not know the codec. It does now, and forgot the command. */
  private asksAgain(command: string): void {
    if (this.wants === 'recorded') return this.goesTo('seek', this.atMs, command)
    this.asksForLive()
  }

  private sendRate(): void {
    if (this.stream?.isOpened === true) this.pace.fitsRate(this.rate)
  }

  /** The hub is up to two seconds further, and those would be played at the old speed first. */
  private goesOnFromHere(): void {
    this.expected.drop()
    this.stopWaitingForEnd()
    this.input.sink()?.plays(false)
    const cmd = this.questions.asks('setRate', true)
    this.send({ t: 'seek', atMs: this.position, cmd })
  }

  /** The hub goes back to the picture on the screen, and steps from there. */
  private returns(): void {
    const cmd = this.questions.overtakes()
    this.isAhead = false
    this.steps.returnsFirst(cmd)
    this.send({ t: 'seek', atMs: this.position, cmd })
  }

  private stands(): void {
    this.isPaused = true
    // One that stands already is where its last picture is.
    if (!this.isStopped) this.isAhead = true
    if (this.awaited?.command === 'resume') this.questions.awaited = null
    this.input.sink()?.plays(false)
    this.fitsPause()
    if (this.shownMs !== null) this.voice.isAt(this.shownMs, true)
  }

  /** The hub stands where the view does, and goes on where it does. */
  protected fitsPause(): void {
    if (this.stream?.isOpened === true) this.pace.fitsPause(this.isPaused)
  }

  private leavesLive(): void {
    if (this.wants === 'recorded') return
    this.wants = 'recorded'
    this.input.leavesLive()
  }

  /** Whatever was on its way is not wanted any more. */
  private overtakes(): void {
    this.finger.forget()
    this.steps.forget()
    this.expected.drop()
    this.stopWaitingForEnd()
    this.isStopped = false
    this.isStarving = false
    this.hasEnded = false
  }

  private sendDragStart({ id }: Drag): void {
    this.questions.asksForDrag()
    this.send({ t: 'scrubStart', ...(id === undefined ? {} : { dragId: id }) })
  }

  private sendFinger({ atMs, hint }: Finger): void {
    const said = hint !== undefined && Number.isFinite(hint.velocity) ? hint : {}
    this.send({ t: 'scrubTo', atMs, cmd: this.questions.next(), ...said })
  }

  /** The hub shows nothing for the rest of a drag it refused: another one, now that it knows. */
  private dragsAgain(): void {
    const { drag } = this
    if (drag === null || drag.atMs === null) return
    this.send({ t: 'seek', atMs: drag.atMs, cmd: this.questions.next() })
    this.sendDragStart(drag)
    this.sendFinger({ atMs: drag.atMs, hint: undefined })
  }

  private send(command: StreamCommand): void {
    if (this.stream?.isOpened !== true) return
    if (command.t === 'pause' || command.t === 'resume') {
      this.pace.told(command.t)
      this.questions.tells(command.t)
    }
    this.stream.send(command)
  }

  private asksForLive(): void {
    this.isGoLiveSent = true
    this.send({ t: 'goLive', cmd: this.questions.asks('goLive') })
    this.pace.asksForLive()
  }

  // ── What comes of it ──────────────────────────────────────────────────────

  private isWanted({ isAnswer }: Run, isStill: boolean, isFirst: boolean): boolean {
    if (this.drag !== null) return isStill
    if (isStill) return !this.steps.isWaiting && (isAnswer || !this.isAhead)
    return isFirst && !this.isPaused && !this.isStopped
  }

  // ── Between the live picture and a recording ──────────────────────────────

  /** A picture of the run the hub shows was drawn. */
  private get isLiveDrawn(): boolean {
    return this.run?.source === 'live' && this.run.hasBegun
  }

  protected get awaited(): Awaited | null {
    return this.questions.awaited
  }

  private get recordingNow(): LeftRecording {
    const { isPaused, isStopped, drag, awaited } = this
    // Its last pictures may not be on the screen yet, and nobody waits for them any more.
    const hasEnded = this.hasEnded || this.endTimer !== null
    const isOnItsWay = awaited !== null && awaited.isQuiet !== true
    const at = drag?.atMs ?? (isOnItsWay ? this.atMs : null)
    // A drag and a change of speed have to end somewhere, too.
    const isBusy = drag !== null || awaited !== null
    const goesTo = at ?? (isBusy ? this.position : null)
    return { isPaused, isStopped, hasEnded, isLooking: this.isHubLooking, goesTo }
  }

  private liveDrawn(part: PicturePart): void {
    this.shownMs = null
    const { run } = this
    const isOfRun = run?.source === 'live' && run.part === part
    if (isOfRun) run.hasBegun = true
    const isThere = isOfRun && this.hubShows === 'live'
    if (this.wants === 'live' && this.awaited !== null && isThere) return this.returnsToLive()
    this.say()
  }

  /** It showed them when it was asked for, and has left them for an older command since. */
  private leftLive(): void {
    if (this.wants !== 'live' || this.awaited !== null) return
    if (this.isGoLiveSent) this.questions.asksStill('goLive')
    else this.asksForLive()
    this.say()
  }

  private returnsToLive(): void {
    this.questions.isOver()
    this.input.isLiveAgain()
    this.say()
  }

  /** The hub shows live pictures, and nothing else was asked of it. */
  private isAtLive(): void {
    this.wants = 'live'
    this.isGoLiveSent = false
    this.isPaused = false
    this.isStopped = false
    if (this.isLiveDrawn) return this.returnsToLive()
    this.questions.awaited = { cmd: null, command: 'goLive' }
    this.say()
  }

  /** `goLive` was refused. */
  private staysRecorded(): void {
    const { left } = this
    this.questions.isOver()
    this.wants = 'recorded'
    this.isPaused = false
    if (left?.isStopped === true) this.isStopped = true
    else {
      this.isAhead = true
      this.atMs = this.shownMs ?? this.atMs
      if (this.isLookingForLive) this.isStopped = true
      else this.goesOnAsBefore(left)
    }
    this.input.staysRecorded()
  }

  /** The hub never left the recording, or did not say: then it is sent there again. */
  private goesOnAsBefore(left: LeftRecording | null): void {
    this.isPaused = left?.isPaused ?? false
    this.hasEnded = left?.hasEnded ?? false
    const isMoving = !this.isPaused && !this.hasEnded
    const isLost = this.isMissingRun || left?.isLooking === true
    const at = left?.goesTo ?? (isLost && isMoving ? this.position : null)
    if (at !== null) this.goesTo('seek', at, 'seek')
    else this.input.sink()?.plays(isMoving)
  }

  protected isAtEnd(): void {
    this.stopWaitingForEnd()
    this.questions.awaited = null
    this.hasEnded = true
    this.say()
  }

  private stopWaitingForEnd(): void {
    if (this.endTimer !== null) clearTimeout(this.endTimer)
    this.endTimer = null
  }

  /** A position was refused: the last picture stays, and the view is where that is. */
  private isRefused(): void {
    this.questions.isOver()
    this.steps.forget()
    if (this.hubShows === 'live') return this.isAtLive()
    this.atMs = this.shownMs ?? this.atMs
    this.isStopped = true
    this.isAhead = true
    this.input.sink()?.plays(false)
  }

  private fingerRefused(command: string, reason: string): void {
    const { drag } = this
    if (drag === null) return
    drag.hasNothing = true
    this.say()
    if (drag.refused.has(reason)) return
    drag.refused.add(reason)
    this.voice.refuse(command, reason)
  }

  // ── What is told ──────────────────────────────────────────────────────────

  /** The picture on the screen, as the hub finds it again, or where the view was sent. */
  protected get position(): number {
    return this.atMs === this.shownMs ? returnTo(this.atMs, this.servedRate) : this.atMs
  }

  private get state(): TimelineState {
    const { wants, hubShows, drag, awaited, isLiveDrawn, hasEnded, isPaused } = this
    return stateOf({
      ...{ wants, hubShows, drag, awaited, isLiveDrawn, hasEnded, isPaused },
      hasPicture: this.shownMs !== null,
      stands: isPaused || this.isStopped,
      isMoving: !this.isStarving && this.stream !== null,
    })
  }

  protected say(): void {
    this.voice.isIn(this.state)
  }
}
