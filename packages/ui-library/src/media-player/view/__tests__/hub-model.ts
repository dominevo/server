/**
 * The hub with recordings, by the rules of the real one: `media-session/timeline-stream.ts` and
 * `media-recorded/recorded-player.ts` of the pipeline addon. A state is told once, what is overtaken
 * is never answered, a command that changes nothing has no answer, and a recording is sent up to two
 * seconds ahead of the picture on the screen.
 */
import type { HubMessage, MediaQuality, PageMessage } from '@dominevo/types/media-protocol'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { type Command, PICTURE_MS, RecordedStream } from './recorded-rig'
import { accepts, type Open } from './view-rig'

const AHEAD_MS = 2_000
const TICK_MS = 20
const STEP_MS = 5
const CLIMB_AFTER_MS = 400
/** One that is given up may still be at work, and one more is all a stream gets. */
const OPENERS_MAX = 2

type HubState = Extract<HubMessage, { t: 'state' }>['state']
type Refused = Extract<HubMessage, { t: 'refused' }>
type Asked = Refused['command']
type Position = Extract<Command, { t: 'scrubTo' }>
type Step = Extract<Command, { t: 'step' }>
type Pace = Extract<Command, { t: 'setRate' | 'pause' | 'resume' | 'step' }>
type Timer = ReturnType<typeof setTimeout>

export interface HubModelOptions {
  /** There is footage between these moments. */
  readonly from: number
  readonly to: number
  /** To find and to read a position. */
  readonly readMs?: number
  /** To open the camera. */
  readonly openMs?: number
  /** Less than the real one is less to send. */
  readonly aheadMs?: number
  /**
   * A position that a speed, a `resume` or a `pause` follows before its picture is there is answered,
   * and they after it. `false`: it is overtaken as well, and only the last one is answered.
   */
  readonly answersPosition?: boolean
}

interface Attempt {
  readonly asked: Asked
  cmd: number | undefined
  isDone: boolean
}

interface LeftProfile {
  readonly shown: MediaQuality
  readonly asked: MediaQuality | null
}

interface Drag {
  next: Position | null
  isReading: boolean
  hasPicture: boolean
  isFailureSaid: boolean
  isGapSaid: boolean
}

const numbered = (cmd: number | undefined): { readonly cmd?: number } =>
  cmd === undefined ? {} : { cmd }

/** One stream of it. */
class StreamModel {
  private readonly pictures: RecordedStream
  private live: Timer | null = null
  private wantsRecorded = false
  private saidState: HubState | null = null
  private goingLive: { cmd: number | undefined } | null = null
  private openers = 0
  // The player of the recording.
  private attempt: Attempt | null = null
  private drag: Drag | null = null
  private playing: Timer | null = null
  private reading: Timer | null = null
  private climbing: Timer | null = null
  private stepping: Timer | null = null
  private underWay: readonly Step[] = []
  private isStopped = true
  private isPaused = false
  private speed = 1
  private rateNow = 1
  private rateCmd: number | undefined
  private steps: readonly Step[] = []
  /** Of the last picture that was sent. */
  private positionMs = 0
  private shownProfile: MediaQuality = 'low'
  /** Of a change of quality that is not there yet. */
  private leftProfile: LeftProfile | null = null
  private isOpened = false
  private isClosed = false

  constructor(
    private readonly hub: HubModel,
    private readonly socket: FakeSocket,
    private readonly open: Open,
    /** Of a clip that is one file: the same timeline over it. Else its first picture opens the stream. */
    private readonly fileOpened: (() => void) | null = null,
  ) {
    this.pictures = new RecordedStream(socket, open.stream)
    this.profile = open.profile
    if (fileOpened !== null) {
      this.wantsRecorded = true
      this.saidState = 'loading'
      return
    }
    if (open.start.kind === 'recorded') {
      this.wantsRecorded = true
      this.saidState = 'loading'
      this.play('open', open.start.atMs, undefined)
    } else setTimeout(() => this.showsLive(undefined), hub.openMs)
  }

  private profile: MediaQuality

  get isLive(): boolean {
    return this.live !== null
  }

  /** Nothing is told of it: the page has closed it, or the connection. */
  close(): void {
    this.isClosed = true
    this.stopsLive()
    this.stopsPlayer()
  }

  hears(message: Command): void {
    if (this.isClosed) return
    if (!this.isOpened && message.t !== 'seek' && message.t !== 'goLive') return
    switch (message.t) {
      case 'close':
        return this.close()
      case 'goLive':
        return this.goLive(message.cmd)
      case 'seek':
      case 'scrubStart':
      case 'scrubCommit':
        this.goingLive = null
        this.wantsRecorded = true
        if (message.t === 'scrubStart') return this.startsDrag()
        return this.play(message.t, message.atMs, message.cmd)
      case 'scrubTo':
        return this.moves(message)
      case 'setProfile':
        if (!this.wantsRecorded) return this.refuses('setProfile', 'command-unsupported', undefined)
        return this.setProfile(message.profile)
      case 'setRate':
      case 'pause':
      case 'resume':
      case 'step':
        if (!this.wantsRecorded) return this.refuses(message.t, 'command-unsupported', message.cmd)
        return this.paces(message)
      default:
    }
  }

  /** A clip that is one file begins, once it was read. */
  beginsAt(atMs: number, cmd: number | undefined): void {
    this.play('open', atMs, cmd)
  }

  // ── Live ──────────────────────────────────────────────────────────────────

  private showsLive(cmd: number | undefined): void {
    if (this.isClosed) return
    if (!this.isOpened) accepts(this.open, this.socket, { recorded: true })
    this.isOpened = true
    this.saidState = null
    this.pictures.plays(this.hub.liveMs, {
      ...{ source: 'live', state: 'live', burst: 1, follow: 1 },
      ...numbered(cmd),
    })
    this.live = setInterval(() => this.pictures.follows(1), PICTURE_MS)
  }

  private stopsLive(): void {
    if (this.live !== null) clearInterval(this.live)
    this.live = null
  }

  private goLive(cmd: number | undefined): void {
    if (this.live !== null) {
      if (!this.wantsRecorded) return
      this.wantsRecorded = false
      this.stopsPlayer()
      return this.tells('live')
    }
    if (this.goingLive !== null) {
      this.goingLive.cmd = cmd
      return
    }
    if (this.openers >= OPENERS_MAX) return this.refuses('goLive', 'busy', cmd)
    this.wantsRecorded = false
    this.stopsPlayer()
    this.tells('loading')
    const going = { cmd }
    this.goingLive = going
    this.openers += 1
    setTimeout(() => {
      this.openers -= 1
      if (this.goingLive !== going || this.isClosed) return
      this.goingLive = null
      if (this.hub.opensLive) return this.showsLive(going.cmd)
      this.refuses('goLive', 'source-unavailable', going.cmd)
      this.wantsRecorded = true
      this.tells('paused')
    }, this.hub.openMs)
  }

  // ── A recording ───────────────────────────────────────────────────────────

  private play(asked: Asked, atMs: number, cmd: number | undefined): void {
    this.stopsTimers()
    this.drag = null
    this.steps = []
    this.leftProfile = null
    this.begins(asked, atMs, cmd)
  }

  private begins(asked: Asked, atMs: number, cmd: number | undefined): void {
    this.stopsTimers()
    if (this.isStopped) this.rateNow = this.targetRate
    this.isStopped = false
    const attempt: Attempt = { asked, cmd, isDone: false }
    this.attempt = attempt
    this.tells('loading')
    this.reading = setTimeout(() => {
      this.reading = null
      attempt.isDone = true
      if (!this.hub.reads) return this.fails(attempt)
      if (this.fileOpened !== null && atMs > this.hub.lastMs) {
        this.shows(this.hub.lastMs, attempt.cmd, this.rateNow === 0)
        return this.ends()
      }
      if (!this.hub.hasFootage(atMs)) return this.isInGap(atMs, attempt)
      // The picture that is shown at that moment.
      const isFile = this.fileOpened !== null
      this.lands(isFile ? Math.floor(atMs / PICTURE_MS) * PICTURE_MS : atMs, attempt.cmd)
    }, this.hub.readMs)
  }

  /** A run whose picture at `atMs` was asked for. */
  private lands(atMs: number, cmd: number | undefined): void {
    this.shows(atMs, cmd, this.rateNow === 0)
    this.tells(this.rateNow === 0 ? 'paused' : 'playing')
    if (this.rateNow !== 0) this.goesOn(atMs)
    this.appliesRate()
    const { steps } = this
    this.steps = []
    for (const step of steps) this.stepsOnce(step)
    if (this.fileOpened === null && this.shownProfile !== this.wanted) {
      this.climbing = setTimeout(() => this.shiftsTo(this.wanted, null), CLIMB_AFTER_MS)
    }
  }

  private shows(atMs: number, cmd: number | undefined, isStill: boolean): void {
    this.stopsLive()
    this.positionMs = atMs
    if (this.fileOpened !== null) this.fileOpened()
    else if (!this.isOpened) accepts(this.open, this.socket, { recorded: true, served: 'low' })
    this.isOpened = true
    const rate = this.rateNow === 0 ? this.speed : this.rateNow
    const source = this.fileOpened === null ? 'recorded' : 'clip'
    const burst = Math.min(3, Math.floor(atMs / PICTURE_MS))
    this.pictures.plays(atMs, { source, isStill, burst, follow: 0, rate, ...numbered(cmd) })
  }

  private goesOn(fromMs: number): void {
    const { rateNow } = this
    const startedAt = performance.now()
    this.playing = setInterval(() => {
      const until = fromMs + (performance.now() - startedAt + this.hub.aheadMs) * rateNow
      while (this.positionMs + PICTURE_MS <= until) {
        if (!this.hub.hasFootage(this.positionMs + PICTURE_MS)) return this.ends()
        this.positionMs += PICTURE_MS
        this.pictures.follows(1, rateNow)
      }
    }, TICK_MS)
  }

  private ends(): void {
    this.halts()
    const { stream } = this.open
    this.pictures.say({ t: 'ended', stream, reason: this.endWord, fallback: false })
  }

  private get endWord(): 'recording-end' | 'clip-end' {
    return this.fileOpened === null ? 'recording-end' : 'clip-end'
  }

  private isInGap(atMs: number, { cmd }: Attempt): void {
    this.halts()
    this.positionMs = atMs
    this.saysGap(atMs, cmd)
    this.tells('paused')
  }

  private saysGap(atMs: number, cmd: number | undefined): void {
    this.stopsLive()
    if (!this.isOpened) accepts(this.open, this.socket, { recorded: true, served: null })
    this.isOpened = true
    const nextAtMs = atMs < this.hub.fromMs ? this.hub.fromMs : null
    this.pictures.say({ t: 'gap', stream: this.open.stream, atMs, nextAtMs, ...numbered(cmd) })
  }

  private fails({ asked, cmd }: Attempt): void {
    this.halts()
    const { leftProfile } = this
    if (leftProfile === null) return this.refuses(asked, 'source-unavailable', cmd)
    // The quality that was shown goes on.
    this.leftProfile = null
    this.shownProfile = leftProfile.shown
    if (leftProfile.asked !== null) {
      this.profile = leftProfile.asked
      this.refuses('setProfile', 'source-unavailable', undefined)
    }
    this.play('resume', this.positionMs, undefined)
  }

  // ── A finger ──────────────────────────────────────────────────────────────

  private startsDrag(): void {
    if (this.drag !== null) return
    this.stopsTimers()
    this.steps = []
    if (this.isStopped) this.rateNow = this.targetRate
    this.isStopped = false
    this.attempt = { asked: 'scrubStart', cmd: undefined, isDone: true }
    this.drag = {
      ...{ next: null, isReading: false },
      ...{ hasPicture: false, isFailureSaid: false, isGapSaid: false },
    }
  }

  private moves(message: Position): void {
    const { drag } = this
    if (drag === null) return this.refuses('scrubTo', 'bad-request', message.cmd)
    drag.next = message
    if (!drag.isReading) this.reads(drag)
  }

  private reads(drag: Drag): void {
    const { next } = drag
    if (next === null) return
    drag.next = null
    drag.isReading = true
    this.reading = setTimeout(() => {
      drag.isReading = false
      this.isUnderFinger(drag, next)
      this.reads(drag)
    }, this.hub.readMs)
  }

  private isUnderFinger(drag: Drag, { atMs, cmd }: Position): void {
    if (!this.hub.reads) {
      if (drag.hasPicture || drag.isFailureSaid) return
      drag.isFailureSaid = true
      return this.refuses('scrubTo', 'source-unavailable', cmd)
    }
    if (this.hub.hasFootage(atMs)) {
      drag.hasPicture = true
      drag.isGapSaid = false
      return this.shows(atMs, cmd, true)
    }
    if (drag.isGapSaid) return
    drag.isGapSaid = true
    this.saysGap(atMs, cmd)
  }

  // ── The speed, and one picture at a time ──────────────────────────────────

  private paces(message: Pace): void {
    if (message.t === 'step') return this.step(message)
    if (message.t === 'setRate') this.speed = message.rate
    else this.isPaused = message.t === 'pause'
    this.rateCmd = message.t === 'pause' ? undefined : message.cmd
    if (message.t === 'resume' && this.isStopped) {
      return this.play('resume', this.positionMs, message.cmd)
    }
    if (this.targetRate !== this.rateNow) this.overtakes(message)
    this.appliesRate()
  }

  /** The command whose picture is not there yet gets no answer any more: only the last one does. */
  private overtakes({ t, cmd }: Exclude<Pace, Step>): void {
    const { attempt } = this
    if (this.isStopped || this.drag !== null || attempt === null || attempt.isDone) return
    if (attempt.asked === 'setRate' || attempt.asked === 'resume') {
      // It would only have gone on from where it is.
      this.stopsTimers()
      attempt.isDone = true
    } else if (!this.hub.answersPosition) {
      attempt.cmd = t === 'pause' ? undefined : cmd
      // The run of the position is at the new speed already.
      if (t !== 'pause') this.rateNow = this.targetRate
    }
  }

  private get targetRate(): number {
    return this.isPaused ? 0 : this.speed
  }

  private appliesRate(): void {
    const rate = this.targetRate
    if (this.isStopped) return this.tells('paused')
    if (rate === this.rateNow) return
    if (rate !== 0 && (this.drag !== null || this.attempt?.isDone === false)) return
    this.rateNow = rate
    if (rate !== 0) return this.begins('setRate', this.positionMs, this.rateCmd)
    this.stopsPlaying()
    this.tells('paused')
  }

  private step(message: Step): void {
    if (this.drag !== null) return this.refuses('step', 'command-unsupported', message.cmd)
    this.isPaused = true
    if (this.isStopped) this.play('step', this.positionMs, message.cmd)
    this.appliesRate()
    if (this.attempt?.isDone === false) this.steps = [...this.steps, message]
    else this.stepsOnce(message)
  }

  private stepsOnce(step: Step): void {
    this.underWay = [...this.underWay, step]
    if (this.underWay.length === 1) this.worksOffSteps()
  }

  /**
   * The next picture follows the last one; the one before it needs another run. It ends what moves
   * or was about to, also when that was asked for after the step.
   */
  private worksOffSteps(): void {
    this.stepping = setTimeout(() => {
      const [step, ...left] = this.underWay
      if (step === undefined) return
      const isBeginning = this.reading !== null
      this.stopsTimers()
      const atMs = this.positionMs + step.dir * PICTURE_MS
      if (step.dir === -1) this.shows(atMs, step.cmd, true)
      else if (isBeginning) this.shows(atMs, this.attempt?.cmd, true)
      else {
        this.positionMs = atMs
        this.pictures.stands()
      }
      this.tells('paused')
      this.underWay = left
      if (left.length > 0) this.worksOffSteps()
    }, STEP_MS)
  }

  // ── The quality ───────────────────────────────────────────────────────────

  private get wanted(): MediaQuality {
    return this.profile === 'auto' ? 'low' : this.profile
  }

  private setProfile(profile: MediaQuality): void {
    const asked = this.profile
    this.profile = profile
    if (this.isStopped || this.drag !== null || this.attempt?.isDone === false) return
    if (this.shownProfile !== this.wanted) this.shiftsTo(this.wanted, asked)
  }

  /**
   * The run of another quality has no number.
   * @param asked what the page wanted before. `null`: the hub does it by itself, and tells no failure.
   */
  private shiftsTo(profile: MediaQuality, asked: MediaQuality | null): void {
    const shown = this.shownProfile
    this.play('setProfile', this.positionMs, undefined)
    this.shownProfile = profile
    this.leftProfile = { shown, asked }
  }

  // ── What is told ──────────────────────────────────────────────────────────

  private refuses(command: Asked, reason: Refused['reason'], cmd: number | undefined): void {
    const { stream } = this.open
    this.pictures.say({ t: 'refused', stream, command, reason, fallback: false, ...numbered(cmd) })
    const isOfPlace = command !== 'setProfile' && reason !== 'command-unsupported'
    if (!isOfPlace || command === 'goLive' || !this.wantsRecorded) return
    if (this.live === null) return this.tells('paused')
    this.wantsRecorded = false
    this.tells('live')
  }

  private tells(state: HubState): void {
    if (state === this.saidState || this.isClosed) return
    this.saidState = state
    this.pictures.say({ t: 'state', stream: this.open.stream, state })
  }

  // ── What ends ─────────────────────────────────────────────────────────────

  private stopsPlaying(): void {
    if (this.playing !== null) clearInterval(this.playing)
    this.playing = null
  }

  private stopsTimers(): void {
    this.stopsPlaying()
    for (const timer of [this.reading, this.climbing, this.stepping]) {
      if (timer !== null) clearTimeout(timer)
    }
    this.reading = null
    this.climbing = null
    this.underWay = []
  }

  /** It keeps the position. */
  private halts(): void {
    this.stopsTimers()
    this.steps = []
    this.isStopped = true
  }

  private stopsPlayer(): void {
    this.halts()
    this.drag = null
    this.attempt = null
    this.isPaused = false
  }
}

export interface FileModel {
  open(atMs: number, cmd: number | undefined): void
  cannot(command: Command): boolean
  hears(command: Command): void
  close(): void
}

/** The hub at the other end of the page. */
export class HubModel {
  /** The recorder answers. */
  reads = true
  /** The camera can be opened. */
  opensLive = true
  /** The judge of rights: the stream never hears what this one refuses. */
  mayWatch = true
  readonly openMs: number
  readonly readMs: number
  readonly aheadMs: number
  readonly answersPosition: boolean
  readonly fromMs: number
  private readonly toMs: number
  private readonly streams = new Map<number, StreamModel>()

  constructor({ from, to, answersPosition = true, ...times }: HubModelOptions) {
    const { openMs = 200, readMs = 30, aheadMs = AHEAD_MS } = times
    this.answersPosition = answersPosition
    ;[this.fromMs, this.toMs] = [from, to]
    ;[this.openMs, this.readMs, this.aheadMs] = [openMs, readMs, aheadMs]
  }

  /** The camera shows another time than any recording. */
  get liveMs(): number {
    return this.toMs * 2
  }

  hasFootage(atMs: number): boolean {
    return atMs >= this.fromMs && atMs < this.toMs
  }

  get lastMs(): number {
    return this.toMs - PICTURE_MS
  }

  /** A clip that its provider gives as one file: anywhere, both ways, also after the end. */
  fileOf(open: Open, socket: FakeSocket, opened: () => void): FileModel {
    const stream = new StreamModel(this, socket, open, opened)
    return {
      open: (atMs, cmd) => stream.beginsAt(atMs, cmd),
      cannot: () => false,
      hears: (command) => stream.hears(command),
      close: () => stream.close(),
    }
  }

  readonly opens = (open: Open, socket: FakeSocket): void => {
    if (open.start.kind === 'recorded' && !this.mayWatch) {
      const refused = { command: 'open', reason: 'not-found', fallback: false } as const
      return socket.say({ t: 'refused', stream: open.stream, ...refused })
    }
    this.streams.set(open.stream, new StreamModel(this, socket, open))
  }

  readonly hears = (message: PageMessage, socket: FakeSocket): void => {
    if (!isCommand(message)) return
    const isOfRecordings = message.t === 'seek' || message.t.startsWith('scrub')
    if (isOfRecordings && !this.mayWatch) {
      const { stream, t } = message
      const cmd = 'cmd' in message ? message.cmd : undefined
      const refused = { reason: 'not-found', fallback: false, ...numbered(cmd) } as const
      socket.say({ t: 'refused', stream, command: t, ...refused })
      const shown = this.streams.get(stream)
      if (shown?.isLive !== false) return
      // What it shows is not for this person any more.
      shown.close()
      return socket.say({ t: 'ended', stream, reason: 'closed', fallback: false })
    }
    this.streams.get(message.stream)?.hears(message)
  }
}

const isCommand = (message: PageMessage): message is Command & { readonly stream: number } =>
  'stream' in message && message.t !== 'open' && message.t !== 'ack'
