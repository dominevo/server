/**
 * The timeline of a view: live or a recording, where, how fast, or standing. It holds what the person
 * asked for last, sends it to the stream there is, and brings a new stream to the same place. What the
 * hub answers to an older command is thrown away. No answer to one ends the view: it is told, and the
 * picture stays.
 */
import type { HubMessage } from '@dominevo/types/media-protocol'
import type { StreamCommand } from '../connection'
import type { Joins, PictureOrigin, PicturePart } from '../sink'
import { FingerPace } from './finger-pace'
import { type AnsweredStep, StepsAsked } from './steps-asked'
import { type AskedPosition, gestureOf, isServedSpeed, positionOf, returnTo } from './timeline-asks'
import type { ArrivedPicture, TimelineStream, ViewTimelineInput } from './timeline-input'
import type {
  ScrubHint,
  TimelineCommands,
  TimelineNews,
  TimelineState,
  ViewStart,
} from './timeline-news'

type Said<T extends HubMessage['t']> = Omit<Extract<HubMessage, { t: T }>, 't' | 'stream'>

interface Run {
  readonly part: PicturePart
  readonly source: 'live' | 'recorded'
  readonly cmd: number | undefined
  /** It is what was asked for, and nothing the hub did by itself. */
  readonly isAnswer: boolean
  /** Its first picture that is not only for the decoder was here. */
  hasBegun: boolean
}

/** A command whose picture is not on the screen. */
interface Awaited {
  /** `null`: the `open` of the stream. */
  readonly cmd: number | null
  /** As the person asked it. */
  readonly command: string
  readonly wasPaused: boolean
  /** The recording goes on from the picture on the screen: nobody sees it wait. */
  readonly isQuiet?: boolean
}

interface Expected extends Pick<ArrivedPicture, 'part' | 'timeMs'> {
  readonly cmd: number | undefined
  readonly step: AnsweredStep | null
}

interface Drag {
  readonly id: string | undefined
  atMs: number | null
  isDrawn: boolean
  /** The hub said that there is nothing to show, or that it cannot. */
  hasNothing: boolean
  readonly refused: Set<string>
}

interface Finger {
  readonly atMs: number
  readonly hint: ScrubHint | undefined
}

const POSITION_EVERY_MS = 250
/** A picture that is here, and was never drawn: the end is told all the same. */
const END_LATE_MS = 1_000
/** A slow disk or link takes its time; after this nothing comes by itself. */
export const RECORDING_FROZEN_MS = 15_000
const ASKS_FOR_PICTURE: ReadonlySet<string> = new Set(['seek', 'scrubCommit', 'resume', 'goLive'])
const UNSUPPORTED = 'command-unsupported'
const BAD = 'bad-request'

export class ViewTimeline implements TimelineCommands {
  private wants: ViewStart['kind']
  /** Where the view is, or was sent to. */
  private atMs: number
  private isPaused = false
  private rate = 1
  /** Of the pictures that come. */
  private servedRate = 1
  private drag: Drag | null = null
  private stream: TimelineStream | null = null
  private lastCmd = 0
  /** What answers a command before this one is of no use any more. */
  private floor = 0
  /** That command has no answer yet: what comes without a number is of before. */
  private isFloorOpen = false
  private rateCmd: number | null = null
  /** What the stream was told; it starts at normal speed. */
  private toldRate = 1
  private awaited: Awaited | null = null
  /** What the hub shows, also when it is not wanted here. */
  private hubShows: ViewStart['kind']
  private run: Run | null = null
  private expected: readonly Expected[] = []
  private newest: Pick<ArrivedPicture, 'part' | 'timeMs'> | null = null
  /** Every picture of the recording that came is on the screen, or was. */
  private isAllDrawn = false
  /** A recorded picture is on the screen. */
  private hasPicture = false
  /** The hub is further than the picture on the screen: what it sent since the pause is not shown. */
  private isAhead = false
  /** After a gap or a refusal the hub stands, without a pause. */
  private isStopped = false
  private isStarving = false
  private hasEnded = false
  private endTimer: ReturnType<typeof setTimeout> | null = null
  private saidState: TimelineState | null = null
  private saidPositionAt = -Infinity
  private saidPosition: number | null = null
  private isStrayFingerSaid = false
  private readonly steps: StepsAsked
  private readonly finger: FingerPace<Finger>
  private isOver = false

  constructor(private readonly input: ViewTimelineInput) {
    const { start } = input
    this.wants = start.kind
    this.hubShows = start.kind
    this.atMs = start.kind === 'recorded' ? (positionOf(start.atMs) ?? 0) : 0
    this.steps = new StepsAsked((stepId, isDrawn) => this.tell({ kind: 'step', stepId, isDrawn }))
    this.finger = new FingerPace((at) => this.sendFinger(at), input.nextFrame)
  }

  /** Where a new stream begins. */
  get start(): ViewStart {
    const isUndecided = this.drag?.atMs === null && this.hubShows === 'live'
    if (this.wants === 'live' || isUndecided) return { kind: 'live' }
    return { kind: 'recorded', atMs: this.drag?.atMs ?? this.atMs }
  }

  get isRecorded(): boolean {
    return this.wants === 'recorded'
  }

  /** The rules of a live picture hold. */
  get isLive(): boolean {
    return this.wants === 'live' && this.awaited === null
  }

  // ── What a person asks ────────────────────────────────────────────────────

  seek(atMs: number): void {
    const at = this.positionFor('seek', atMs)
    if (at === null) return
    // The hub keeps a pause over a seek. Without an answer to it: the seek overtakes it.
    if (this.isPaused) this.send({ t: 'resume', cmd: this.nextCmd() })
    this.isPaused = false
    this.goesTo('seek', at, 'seek')
  }

  scrubStart(dragId?: string): void {
    if (this.isRefusedHere('scrubStart') || this.drag !== null) return
    this.leavesLive()
    this.overtakes()
    this.awaited = null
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
      if (!this.isStrayFingerSaid && !this.isOver) this.refuse('scrubTo', BAD)
      this.isStrayFingerSaid = true
      return
    }
    const at = this.positionFor('scrubTo', atMs)
    if (at === null) return
    const isFirst = drag.atMs === null
    drag.atMs = at
    // A camera that is still being opened, or woken, is not waited for.
    if (isFirst && this.stream?.isOpened !== true) return this.input.reopens()
    this.finger.take({ atMs: at, hint })
  }

  scrubCommit(atMs: number, dragId?: string): void {
    const at = this.positionFor('scrubCommit', atMs)
    if (at === null) return
    const id = gestureOf(dragId) ?? this.drag?.id
    this.goesTo('scrubCommit', at, 'scrubCommit', id)
  }

  setRate(rate: number): void {
    if (this.isRefusedOnLive('setRate')) return
    if (!isServedSpeed(rate)) return this.refuse('setRate', rate < 0 ? UNSUPPORTED : BAD)
    if (rate === this.rate) return
    this.rate = rate
    this.sendRate()
    if (this.state === 'playing' && this.hasPicture && this.stream?.isOpened === true) {
      this.goesOnFromHere()
    }
  }

  pause(): void {
    if (this.isRefusedOnLive('pause') || this.isPaused) return
    this.stands()
    this.say()
  }

  resume(): void {
    if (this.isRefusedOnLive('resume')) return
    if (!this.isPaused && !this.isStopped && !this.hasEnded) return
    this.isPaused = false
    const cmd = this.nextCmd()
    this.send({ t: 'resume', cmd })
    // It plays from the release on.
    if (this.drag !== null) return
    if (this.awaited !== null && !this.isFloorOpen) this.input.sink()?.plays(true)
    // The hub would go on from the last picture it sent.
    if (this.isAhead && this.hasPicture && this.awaited === null) {
      return this.goesTo('seek', returnTo(this.atMs, this.servedRate), 'resume')
    }
    this.isStopped = false
    this.hasEnded = false
    this.awaited ??= { cmd, command: 'resume', wasPaused: true }
    this.say()
  }

  step(dir: 1 | -1, stepId?: string): void {
    const id = gestureOf(stepId)
    const isRefused = this.drag !== null || !this.isRecorded || this.input.isServed() === false
    if (isRefused || this.isOver) {
      this.refuse('step', UNSUPPORTED)
      return this.tell({ kind: 'step', stepId: id ?? null, isDrawn: false })
    }
    if (!this.isPaused) this.stands()
    if (this.isAhead && this.hasPicture && this.awaited === null) this.returns()
    this.hasEnded = false
    const cmd = this.nextCmd()
    this.steps.add(cmd, id ?? null)
    this.send({ t: 'step', dir, cmd, ...(id === undefined ? {} : { stepId: id }) })
    this.say()
  }

  goLive(): void {
    if (this.wants === 'live' || this.isOver) return
    const wasPaused = this.isPaused
    this.wants = 'live'
    this.overtakes()
    this.drag = null
    this.isPaused = false
    this.input.sink()?.plays(false)
    this.input.asksForLive()
    const cmd = this.asksWith('goLive', wasPaused)
    if (this.stream?.isOpened === true) this.send({ t: 'goLive', cmd })
    else this.input.reopens()
    this.say()
  }

  warm(atMs: number): void {
    const at = positionOf(atMs)
    if (at !== null && this.input.isServed() !== false) this.send({ t: 'warm', atMs: at })
  }

  // ── The streams of the view ───────────────────────────────────────────────

  /** A new stream is about to be opened from `start`. */
  opensOn(stream: TimelineStream): void {
    const { awaited, isPaused: wasPaused } = this
    const { kind } = this.start
    this.lost()
    this.stream = stream
    this.run = null
    this.hubShows = kind
    this.toldRate = 1
    this.isFloorOpen = false
    this.hasEnded = false
    this.isStopped = false
    if (this.wants === 'recorded') {
      this.awaited = this.drag === null ? { cmd: null, command: 'open', wasPaused } : null
    } else if (awaited !== null) this.awaited = { cmd: null, command: 'goLive', wasPaused }
    // A live view says `live` with its first picture.
    if (!this.isLive) this.say()
  }

  /** The live picture comes from another stream, which is on the screen already. */
  goesOnWith(stream: TimelineStream): void {
    this.stream = stream
    this.toldRate = 1
  }

  /** Until the next one: where it was, and paused if it was. */
  lost(): void {
    this.stream = null
    this.steps.forget()
    this.dropExpected()
    this.stopWaitingForEnd()
    this.newest = null
    if (this.wants === 'recorded') this.say()
  }

  /** No stream shows it, and none is tried: the last picture stays. */
  cannotOpen(reason: string): void {
    if (this.wants !== 'recorded') return
    this.awaited = null
    this.isStopped = true
    this.refuse('open', reason)
    this.say()
  }

  /** The hub opened it: what is not in an `open` follows. */
  opened(): void {
    if (this.wants !== 'recorded') return
    this.sendRate()
    if (this.isPaused) {
      this.isAhead = true
      this.send({ t: 'pause', cmd: this.nextCmd() })
    }
    const { drag } = this
    if (drag === null) return
    this.sendDragStart(drag)
    if (drag.atMs !== null) this.sendFinger({ atMs: drag.atMs, hint: undefined })
  }

  close(): void {
    this.finger.forget()
    this.steps.forget()
    this.dropExpected()
    this.stopWaitingForEnd()
    this.isOver = true
  }

  // ── What the hub says ─────────────────────────────────────────────────────

  /** @returns how its pictures join what is here; `null`: they answer an older command. */
  joins({ source, cmd }: Said<'run'>): Joins | null {
    this.hubShows = source === 'live' ? 'live' : 'recorded'
    if (this.isOld(cmd)) return null
    const isByItself = cmd === undefined && this.awaited?.cmd !== null
    return isByItself ? 'after' : 'now'
  }

  /** @param part what its pictures belong to from here on. */
  begins({ source, cmd, rate }: Said<'run'>, part: PicturePart): void {
    const isAnswer = cmd !== undefined || this.awaited?.cmd === null
    this.run = {
      ...{ part, cmd, isAnswer, hasBegun: false },
      source: source === 'live' ? 'live' : 'recorded',
    }
    this.isFloorOpen = false
    if (source === 'live') return
    this.servedRate = rate
    this.stopWaitingForEnd()
    this.input.sink()?.plays(!this.isPaused && this.drag === null)
  }

  /** @returns whether the playhead goes to it. */
  arrives(picture: ArrivedPicture): boolean {
    const { run } = this
    if (run === null || run.source === 'live') return false
    const { part, timeMs, burst } = picture
    this.newest = { part, timeMs }
    this.isAllDrawn = false
    if (burst) return false
    const isFirst = !run.hasBegun
    run.hasBegun = true
    const cmd = isFirst ? run.cmd : undefined
    const step = picture.still && this.drag === null ? this.steps.answeredBy(cmd) : null
    if (step === null && !this.isWanted(run, picture.still, isFirst)) return false
    if (step !== null) this.isAhead = false
    this.expected = [...this.expected, { part, timeMs, cmd: run.cmd, step }]
    return true
  }

  /** `state live`: the answer to a `goLive` while the live picture never stopped. */
  saysLive(): void {
    if (this.wants !== 'live' || !this.isFloorOpen || this.hubShows !== 'live') return
    this.isFloorOpen = false
    this.returnsToLive()
  }

  gap({ atMs, nextAtMs, cmd }: Said<'gap'>): void {
    this.hubShows = 'recorded'
    if (this.isOld(cmd) || this.wants === 'live') return
    if (this.drag !== null) this.drag.hasNothing = true
    else {
      this.isFloorOpen = false
      this.awaited = null
      this.steps.forget()
      this.isStopped = true
      this.isAhead = false
      this.atMs = atMs
      this.input.sink()?.plays(false)
    }
    this.tell({ kind: 'gap', atMs, nextAtMs })
    this.say()
  }

  /** @returns `false`: it is the end of the stream, and not of the recording. */
  ends({ reason, cmd }: Said<'ended'>): boolean {
    if (reason !== 'recording-end') return false
    if (this.isOld(cmd) || this.wants === 'live' || this.drag !== null) return true
    this.isFloorOpen = false
    const sink = this.input.sink()
    sink?.recordingEnds()
    // It comes after the last picture, which may not be on the screen yet.
    if (cmd !== undefined || this.newest === null || this.isAllDrawn) this.isAtEnd()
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
      return this.refuse(command, answer === 'no' ? 'codec-unsupported' : reason)
    }
    if (command === 'setRate') {
      if (cmd === this.rateCmd) {
        this.rate = this.servedRate
        this.toldRate = this.servedRate
      }
      return this.refuse(command, reason)
    }
    if (this.isOld(cmd)) return
    const answer = canBeAsked ? this.stream?.answers(codec) : 'known'
    const why = answer === 'no' ? 'codec-unsupported' : reason
    if (command === 'scrubStart' || command === 'scrubTo') {
      return answer === 'yes' ? this.dragsAgain() : this.fingerRefused(command, why)
    }
    if (command === 'step' || this.steps.has(cmd)) {
      this.isStopped = true
      this.isFloorOpen = false
      this.refuse('step', why)
      this.steps.forget()
      return this.say()
    }
    if (!ASKS_FOR_PICTURE.has(command)) return this.refuse(command, why)
    const { awaited } = this
    const asked = awaited !== null && awaited.cmd === cmd ? awaited.command : command
    if (answer === 'yes') return this.asksAgain(asked, awaited?.wasPaused ?? false)
    this.isRefused(command, reason, awaited?.wasPaused ?? false)
    this.refuse(asked, why)
    this.say()
  }

  // ── What the screen says ──────────────────────────────────────────────────

  drawn({ part, timeMs, capturedAtMs, role }: PictureOrigin): void {
    if (this.wants === 'live') return this.liveDrawn(part, role !== undefined)
    if (role === undefined) return
    const at = this.expected.findLastIndex((one) => one.part === part && one.timeMs <= timeMs)
    // The old position goes on until the new one is here.
    if (at === -1 && this.awaited !== null) return
    this.reached(this.expected.slice(0, at + 1))
    this.expected = this.expected.slice(at + 1)
    this.hasPicture = true
    this.isStarving = false
    if (this.awaited === null && this.drag === null) this.atMs = capturedAtMs ?? this.atMs
    this.tellPosition(capturedAtMs, at !== -1)
    const { drag, newest } = this
    if (drag !== null && !drag.isDrawn && at !== -1) {
      drag.isDrawn = true
      this.tell({ kind: 'scrub-drawn', dragId: drag.id ?? null })
    }
    this.isAllDrawn = newest?.part === part && timeMs >= newest.timeMs
    if (this.endTimer !== null && this.isAllDrawn && !this.isPaused) return this.isAtEnd()
    this.say()
  }

  /** The recording should move, and does not. */
  standing(forMs: number): void {
    if (this.wants !== 'recorded' || (this.saidState !== 'playing' && !this.isStarving)) return
    this.isStarving = true
    this.say()
    if (forMs >= RECORDING_FROZEN_MS) this.input.isFrozen()
  }

  // ── The way there ─────────────────────────────────────────────────────────

  /** @param command as the person asked it, for what is told of it. */
  private goesTo(t: AskedPosition, atMs: number, command: string, dragId?: string): void {
    const wasPaused = this.isPaused
    this.leavesLive()
    this.overtakes()
    this.drag = null
    this.isAhead = false
    this.atMs = atMs
    // What was shown of a recording stands until then; a live picture goes on.
    this.input.sink()?.plays(false)
    const cmd = this.asksWith(command, wasPaused)
    const id = t === 'scrubCommit' && dragId !== undefined ? { dragId } : {}
    const { stream } = this
    // A stream that starts in a recording takes another position before it is open.
    if (stream !== null && (stream.isOpened || stream.startsRecorded)) {
      stream.send({ t, atMs, cmd, ...id })
      this.sendRate()
    } else this.input.reopens()
    this.say()
  }

  /** The hub said no only because it did not know the codec. It does now, and forgot the command. */
  private asksAgain(command: string, wasPaused: boolean): void {
    if (this.wants === 'recorded') return this.goesTo('seek', this.atMs, command)
    this.send({ t: 'goLive', cmd: this.asksWith('goLive', wasPaused) })
  }

  private sendRate(): void {
    if (this.stream?.isOpened !== true || this.rate === this.toldRate) return
    this.toldRate = this.rate
    this.rateCmd = this.nextCmd()
    this.send({ t: 'setRate', rate: this.rate, cmd: this.rateCmd })
  }

  /** The hub is up to two seconds further, and those would be played at the old speed first. */
  private goesOnFromHere(): void {
    this.dropExpected()
    this.stopWaitingForEnd()
    this.input.sink()?.plays(false)
    const cmd = this.asksWith('setRate', false, true)
    this.send({ t: 'seek', atMs: returnTo(this.atMs, this.servedRate), cmd })
  }

  private asksWith(command: string, wasPaused: boolean, isQuiet = false): number {
    const cmd = this.nextCmd()
    this.floor = cmd
    this.isFloorOpen = true
    this.awaited = { cmd, command, wasPaused, isQuiet }
    return cmd
  }

  /** The hub goes back to the picture on the screen, and steps from there. */
  private returns(): void {
    const cmd = this.nextCmd()
    this.floor = cmd
    this.isFloorOpen = true
    this.isAhead = false
    this.steps.returnsFirst(cmd)
    this.send({ t: 'seek', atMs: returnTo(this.atMs, this.servedRate), cmd })
  }

  private stands(): void {
    this.isPaused = true
    // One that stands already is where its last picture is.
    if (!this.isStopped) this.isAhead = true
    if (this.awaited?.command === 'resume') this.awaited = null
    this.input.sink()?.plays(false)
    this.send({ t: 'pause', cmd: this.nextCmd() })
    this.sayPosition(this.atMs)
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
    this.dropExpected()
    this.stopWaitingForEnd()
    this.isStopped = false
    this.isStarving = false
    this.hasEnded = false
  }

  private dropExpected(): void {
    const { expected } = this
    this.expected = []
    for (const { step } of expected) this.tellStep(step, false)
  }

  private sendDragStart({ id }: Drag): void {
    // A whole drag is one command: its pictures come later than its newest position.
    this.floor = this.lastCmd + 1
    this.isFloorOpen = false
    this.send({ t: 'scrubStart', ...(id === undefined ? {} : { dragId: id }) })
  }

  private sendFinger({ atMs, hint }: Finger): void {
    const said = hint !== undefined && Number.isFinite(hint.velocity) ? hint : {}
    this.send({ t: 'scrubTo', atMs, cmd: this.nextCmd(), ...said })
  }

  /** The hub shows nothing for the rest of a drag it refused: another one, now that it knows. */
  private dragsAgain(): void {
    const { drag } = this
    if (drag === null || drag.atMs === null) return
    this.send({ t: 'seek', atMs: drag.atMs, cmd: this.nextCmd() })
    this.sendDragStart(drag)
    this.sendFinger({ atMs: drag.atMs, hint: undefined })
  }

  private send(command: StreamCommand): void {
    if (this.stream?.isOpened === true) this.stream.send(command)
  }

  private nextCmd(): number {
    this.lastCmd += 1
    return this.lastCmd
  }

  // ── What comes of it ──────────────────────────────────────────────────────

  private isOld(cmd: number | undefined): boolean {
    return cmd === undefined ? this.isFloorOpen : cmd < this.floor
  }

  private isWanted({ isAnswer }: Run, isStill: boolean, isFirst: boolean): boolean {
    if (this.drag !== null) return isStill
    if (isStill) return !this.steps.isWaiting && (isAnswer || !this.isAhead)
    // Asked for, and the pause came while it was on its way: it is shown, and stands.
    return isFirst && (!this.isPaused || (isAnswer && this.awaited !== null))
  }

  private reached(expected: readonly Expected[]): void {
    const last = expected.at(-1)
    if (last === undefined) return
    for (const { step } of expected.slice(0, -1)) this.tellStep(step, false)
    this.tellStep(last.step, true)
    const { awaited } = this
    if (awaited === null) return
    if (awaited.cmd === null || (last.cmd !== undefined && last.cmd >= awaited.cmd)) {
      this.awaited = null
    }
  }

  private liveDrawn(part: PicturePart, isRecorded: boolean): void {
    if (this.awaited === null) return this.say()
    const { run } = this
    if (isRecorded || this.isFloorOpen || run?.source !== 'live' || run.part !== part) return
    this.returnsToLive()
  }

  private returnsToLive(): void {
    this.awaited = null
    this.hasPicture = false
    this.input.isLiveAgain()
    this.say()
  }

  private isAtEnd(): void {
    this.stopWaitingForEnd()
    this.awaited = null
    this.hasEnded = true
    this.say()
  }

  private stopWaitingForEnd(): void {
    if (this.endTimer !== null) clearTimeout(this.endTimer)
    this.endTimer = null
  }

  private isRefused(command: string, reason: string, wasPaused: boolean): void {
    this.isFloorOpen = false
    this.awaited = null
    if (command === 'goLive') {
      this.wants = 'recorded'
      this.isAhead = true
      // The one refusal that did not stop the recording.
      this.isStopped = reason !== 'busy'
      this.isPaused = wasPaused && !this.isStopped
      this.input.sink()?.plays(!this.isStopped && !this.isPaused)
      return
    }
    if (this.hubShows === 'live') {
      // The live picture never stopped.
      this.wants = 'live'
      this.isPaused = false
      return this.input.isLiveAgain()
    }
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
    this.refuse(command, reason)
  }

  // ── What is refused without the hub ───────────────────────────────────────

  private isRefusedHere(command: string): boolean {
    if (this.isOver) return true
    if (this.input.isServed() !== false) return false
    this.refuse(command, UNSUPPORTED)
    return true
  }

  private isRefusedOnLive(command: string): boolean {
    if (this.isRefusedHere(command)) return true
    if (this.wants === 'recorded') return false
    this.refuse(command, UNSUPPORTED)
    return true
  }

  private positionFor(command: string, atMs: number): number | null {
    if (this.isRefusedHere(command)) return null
    const at = positionOf(atMs)
    if (at === null) this.refuse(command, BAD)
    return at
  }

  // ── What is told ──────────────────────────────────────────────────────────

  private get state(): TimelineState {
    const { drag } = this
    if (this.wants === 'live') return this.awaited === null ? 'live' : 'loading'
    if (drag !== null) {
      if (this.hasPicture) return 'paused'
      if (!drag.hasNothing) return 'loading'
      return this.hubShows === 'live' ? 'live' : 'paused'
    }
    if (this.awaited !== null && this.awaited.isQuiet !== true) {
      const isSamePicture = this.awaited.cmd === null && this.isPaused && this.hasPicture
      return isSamePicture ? 'paused' : 'loading'
    }
    if (this.hasEnded) return 'ended'
    if (this.isPaused || this.isStopped) return 'paused'
    return this.isStarving || this.stream === null ? 'loading' : 'playing'
  }

  private say(): void {
    const { state } = this
    if (state === this.saidState) return
    this.saidState = state
    this.tell({ kind: 'state', state })
  }

  private tellPosition(atMs: number | null, isAsked: boolean): void {
    const isDue = this.input.now() - this.saidPositionAt >= POSITION_EVERY_MS
    if (atMs !== null && (isAsked || isDue)) this.sayPosition(atMs)
  }

  private sayPosition(atMs: number): void {
    const position = Math.round(atMs)
    if (!this.hasPicture || position === this.saidPosition) return
    this.saidPositionAt = this.input.now()
    this.saidPosition = position
    this.tell({ kind: 'position', atMs: position })
  }

  private tellStep(step: AnsweredStep | null, isDrawn: boolean): void {
    if (step?.stepId !== undefined) this.tell({ kind: 'step', stepId: step.stepId, isDrawn })
  }

  private refuse(command: string, reason: string): void {
    this.tell({ kind: 'refused', command, reason })
  }

  private tell(news: TimelineNews): void {
    if (!this.isOver) this.input.tell(news)
  }
}
