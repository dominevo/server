import type { CamProfile, MediaAccept, MediaQuality } from '@dominevo/types'
import { isTile } from '../media-session/auto-rule.js'
import {
  numbered,
  type OpenRefusal,
  type RecordedAsk,
  type RecordedCommand,
  type RecordedPlayer,
  type RecordedPlayInput,
} from '../media-session/index.js'
import { type ControlMessage, clampPlaybackRate } from '../recorded/control-protocol.js'
import { profileSearchOrder } from '../recorded/playback-profile-fallback.js'
import {
  type FeederStateTransition,
  type LocateResult,
  type PlacedUnit,
  RecordedFeeder,
  type ScrubTierMiss,
} from '../recorded/recorded-feeder.js'
import type { RecordedAccess, RecordedReading } from '../recorded/recorded-reading.js'
import type { ScrubFragmentCache } from '../recorded/scrub-fragment-cache.js'
import { readFragmentSound } from '../recorded/segment-sound.js'
import { type ScrubTierMissOptions, TimelineSession } from '../recorded/timeline-session.js'
import { AutoQuality } from './auto-quality.js'
import { Climb, type Warmed } from './climb.js'
import { PositionPace } from './position-pace.js'
import { QualityLook } from './quality-look.js'
import type { ReadLane } from './read-turns.js'
import { asBuffer, type CodecRefusal, codecOf, RecordedCodecs } from './recorded-codecs.js'
import { SoundReader, type SoundReaderDeps } from './sound-reader.js'
import { StepsUnderWay } from './steps-under-way.js'

/** What the player reads through; its viewer made it for this stream. */
export interface PlayerReading {
  readonly locate: RecordedAccess['locate']
  readonly readBytes: RecordedAccess['readBytes']
  readonly reading: RecordedReading
  readonly lane: ReadLane
  /** The memory of this stream, taken with the first call and after `forget` again. */
  readonly cache: () => ScrubFragmentCache
  /** Gives the memory back: no recording is shown for now. */
  readonly forget: () => void
  /** What makes AAC of the sound, and its lines. */
  readonly sound: Pick<SoundReaderDeps, 'logger' | 'spawn' | 'ffmpegPath'>
  readonly hasSound: () => boolean
  /** Ends the reads and gives the memory back. */
  readonly release: () => void
  /** `false`: the disk is slow, and nothing is read that nobody waits for. */
  readonly isFast: () => boolean
  /** What its own lines call it. Absent: a recording. */
  readonly noun?: 'recording' | 'clip'
  /** The lines of the reader itself, within their own budget. */
  readonly onLog: (message: string, data: Record<string, unknown>) => void
}

/** The newest command that moves the pointer. One that is overtaken gets no answer. */
interface Attempt {
  command: RecordedAsk
  /** The number the page gave it, until a `run` or another answer repeated it. */
  cmd: number | undefined
  /** `null` until the finger is somewhere. */
  askedMs: number | null
  readonly dragId: string | undefined
  /** A change of quality: what is shown again when the other one cannot be read. */
  readonly back: Back | null
  readonly from: { readonly at: number; readonly bytes: number; readonly ms: number }
  /** The qualities that were looked at and cannot be played, with the reason. */
  readonly refused: Map<string, CodecRefusal>
  /** Only the speed changes: nothing new is shown. */
  readonly isSpeed: boolean
  /** It landed, or was answered in another way. */
  isDone: boolean
}

/** A command that changes the speed and not the position. */
interface SpeedAsk {
  readonly command: 'setRate' | 'resume'
  readonly cmd: number | undefined
}

interface Back {
  readonly profile: CamProfile
  /** `null`: the player changed by itself. Else what the page wanted before. */
  readonly wanted: MediaQuality | null
}

interface PlayOptions {
  /** The quality to begin with; without it the one that is there soonest. */
  readonly first?: CamProfile
  readonly dragId?: string
  readonly cmd?: number
  readonly back?: Back | null
  /** Not the page, but the player. */
  readonly isOwn?: boolean
}

interface BeginOptions extends Pick<PlayOptions, 'dragId' | 'back'> {
  readonly isSpeed?: boolean
}

interface Drag {
  /** The quality that was on the screen when it began. */
  readonly beganIn: CamProfile
  readonly id: string | undefined
  /** The numbers of the positions the reader has, the newest last. */
  asked: readonly { readonly atMs: number; readonly cmd: number | undefined }[]
  /** Why nothing is shown for the rest of it. */
  refusal: OpenRefusal | null
  /** Where footage goes on, as the page was told last; `undefined`: a picture was shown since. */
  gapSaid: number | null | undefined
  isGapLogged: boolean
  /** The page was told that a position could not be read. */
  isFailureSaid: boolean
  /** A picture of it left already: until then what waits is of the time before the drag. */
  hasPicture: boolean
}

/** One feeder of the timeline, as this host sees it. */
interface Reader {
  readonly profile: string
  /** Its pictures cannot be played by this device: none leaves. */
  isBlocked: boolean
  isAnnounced: boolean
  /**
   * Another position is looked up, and the timeline did not turn to it yet. What plays goes on
   * (`plays`), but a place this reader still arrives at is not the answer to anything, nor is what
   * follows it shown (`arrived`).
   */
  overtaken: 'plays' | 'arrived' | null
  lastEpochMs: number
}

/** A step that waits for the picture it begins at. */
interface Step {
  readonly dir: 1 | -1
  readonly cmd?: number
}

type FingerAt = Extract<RecordedCommand, { t: 'scrubTo' }>

const LOWEST = 'low'
/** More positions of the finger than are ever on their way. */
const ASKED_KEPT = 64
const FAILED: OpenRefusal = { reason: 'source-unavailable', fallback: false }
const NOT_DONE: OpenRefusal = { reason: 'command-unsupported', fallback: false }
const NO_DRAG: OpenRefusal = { reason: 'bad-request', fallback: false }

const isProfile = (word: string): word is CamProfile =>
  word === 'high' || word === 'mid' || word === 'low'

/**
 * The timeline of one stream of the media protocol: the second host of {@link TimelineSession}, next
 * to the WebRTC view (planning#1368). Seeking, dragging, stepping, speeds, gaps and the memory are
 * the timeline's. Here is what a host adds: which quality is shown first and when a better one
 * follows, which recordings the device can play, and the answer to every command.
 */
export class TimelinePlayer implements RecordedPlayer {
  private readonly timeline: TimelineSession
  private readonly codecs: RecordedCodecs
  private readonly pace: PositionPace<FingerAt>
  private readonly climb: Climb
  private readonly quality: QualityLook
  /** The player's own change, while a command waits for its picture. */
  private waits: CamProfile | null = null
  /** What the named quality needs at normal speed that is not shown yet, 0 while nobody read it. */
  private climbKbps = 0
  /** The quality the page named last; while there is {@link auto}, that chooses. */
  private named: CamProfile = LOWEST
  private auto: AutoQuality | null = null
  private attempt: Attempt | null = null
  private drag: Drag | null = null
  private reader: Reader | null = null
  /** The quality of the pictures the page saw last. */
  private onScreen: CamProfile = LOWEST
  /** Nothing moves by itself: `resume` has to go to the position again. */
  private isStopped = true
  private isPaused = false
  /** The pictures move by themselves now. */
  private isMoving = false
  private speed = 1
  /** The speed the timeline has, 0 while it is paused. */
  private rateNow = 1
  private steps: readonly Step[] = []
  private readonly stepping = new StepsUnderWay()
  /** A speed or a `resume` that waits for the picture of another command. */
  private speedAsk: SpeedAsk | null = null
  private readonly sound: SoundReader
  private positionMs: number | null = null
  /** Where footage goes on after the moment that was looked up last. */
  private edge: { readonly atMs: number; readonly nextMs: number | null } | null = null
  private tierSearch: Promise<void> = Promise.resolve()
  private warmNext: number | null = null
  private isWarming = false
  private closed = false
  private opened = 0
  private refusals = 0
  private gaps = 0

  constructor(
    private readonly input: RecordedPlayInput,
    private readonly from: PlayerReading,
  ) {
    const { deviceId, accept, profile } = input
    if (profile === 'auto') this.auto = this.automatic(LOWEST)
    else this.named = profile
    this.codecs = new RecordedCodecs(accept)
    this.sound = new SoundReader(
      {
        ...{ deviceId, ...from.sound },
        onFrame: (frame) => input.events.sound(frame),
        onSilence: (reason) => input.events.silence(reason),
      },
      input.sound,
    )
    this.quality = new QualityLook({
      ...{ deviceId, codecs: this.codecs, locate: from.locate, reading: from.reading },
      ...{ cache: from.cache, isFast: from.isFast },
      positionMs: () => (this.closed ? null : this.positionMs),
    })
    this.pace = new PositionPace((at) => this.fingerAt(at))
    this.climb = new Climb({
      warm: (to) => this.warmQuality(to),
      go: (to) => this.change(to),
      missed: (to, tries, againInMs) => {
        this.climbKbps = 0
        this.log(
          'media stream: a better quality cannot be read, the smaller one stays',
          'setProfile',
          { to, tries, againInMs },
        )
      },
    })
    this.timeline = new TimelineSession({
      deviceId,
      session: {
        setLiveFeedGate: () => {},
        pushRecordedAccessUnit: () => {},
        requestKeyframe: () => {},
        // What the page is told comes from the reader itself, with the reason.
        sendControl: () => {},
      },
      // The session asked the judge for this command already, as it does for every one.
      mayPlay: () => true,
      newestPositionWins: true,
      locate: (args) => this.locatePlayable(args),
      mayStepUp: (to) =>
        this.auto === null ||
        (isProfile(to) && this.auto.mayShowInDrag(to, this.drag?.beganIn ?? LOWEST)),
      makeFeeder: (quality) => this.makeFeeder(quality),
      onLog: from.onLog,
    })
  }

  get hasSound(): boolean {
    return this.from.hasSound()
  }

  setSound(on: boolean): void {
    this.sound.set(on)
  }

  open(atMs: number): void {
    this.play('open', atMs)
  }

  command(command: RecordedCommand): boolean {
    switch (command.t) {
      case 'seek':
        this.play('seek', command.atMs, command)
        return true
      case 'scrubStart':
        this.startDrag(command.dragId)
        return true
      case 'scrubTo':
        this.moveFinger(command)
        return true
      case 'scrubCommit':
        this.play('scrubCommit', command.atMs, {
          cmd: command.cmd,
          dragId: command.dragId ?? this.drag?.id,
        })
        return true
      case 'setRate':
        this.setSpeed(command.rate, command.cmd)
        return true
      case 'pause':
        this.isPaused = true
        this.speedAsk = null
        this.applyRate()
        return true
      case 'resume':
        this.resume(command.cmd)
        return true
      case 'step':
        this.step(command)
        return true
    }
  }

  warm(atMs: number): void {
    this.warmNext = atMs
    if (!this.isWarming) void this.warmNewest()
  }

  setProfile(profile: MediaQuality): void {
    if (profile === 'auto' && this.auto !== null) return
    const back = this.backTo(this.auto === null ? this.named : 'auto')
    const { reader } = this
    this.choose(profile)
    this.givesUpClimb()
    if (this.isStopped || this.drag !== null) return
    if (this.attempt?.isDone === false) return
    // "Automatic" goes on from what is shown.
    if (reader !== null && (this.auto !== null || reader.profile === this.wanted)) {
      this.sayServed(reader)
      this.auto?.plays(this.isMoving)
      return this.goOnFrom(reader)
    }
    this.play('setProfile', this.positionMs, { first: this.wanted, back })
  }

  answered(accept: MediaAccept): void {
    this.codecs.answered(accept)
    this.climb.retry()
    this.auto?.answered(accept)
  }

  settled(seq: number): void {
    this.send({ t: 'scrubAck', seq })
  }

  needsKbps(): number {
    if (this.isStopped) return 0
    return this.auto?.needsKbps() ?? this.climbKbps * this.speed
  }

  stop(): void {
    this.halt()
    this.givesUpClimb()
    this.auto?.stop()
    this.drag = null
    this.onScreen = LOWEST
    this.attempt = null
    this.isPaused = false
    this.warmNext = null
    this.from.forget()
  }

  close(): Readonly<Record<string, unknown>> {
    this.closed = true
    this.climb.cancel()
    const auto = this.auto === null ? {} : { auto: this.auto.close() }
    this.pace.forget()
    this.warmNext = null
    this.timeline.dispose()
    this.sound.close()
    const { lane, release } = this.from
    release()
    const { opened, refusals, gaps } = this
    return { recorded: { opened, refusals, gaps, readBytes: lane.bytes, readMs: lane.ms, ...auto } }
  }

  // ── What the page asks ────────────────────────────────────────────────────

  private backTo(wanted: MediaQuality | null): Back | null {
    const profile = this.reader?.profile
    return profile !== undefined && isProfile(profile) ? { profile, wanted } : null
  }

  private play(
    command: RecordedAsk,
    atMs: number | null,
    { first, dragId, cmd, back = null, isOwn = false }: PlayOptions = {},
  ): void {
    if (atMs === null) return this.answer(command, FAILED, 'there is no position yet', cmd)
    const wasDrag = this.drag !== null
    this.pace.forget()
    if (isOwn) this.climb.stop()
    else this.moves()
    this.drag = null
    this.steps = []
    this.begin(command, atMs, cmd, { dragId, back })
    this.goesOn()
    if (this.reader !== null) this.reader.overtaken = 'plays'
    const { deviceId } = this.input
    // The release of a drag stays on the quality of the drag, which is in memory.
    if (command === 'scrubCommit' && wasDrag) {
      return this.send({
        t: 'scrubCommit',
        epoch: atMs,
        ...(dragId === undefined ? {} : { dragId }),
      })
    }
    const profile = first ?? this.soonest(atMs)
    this.send({ t: 'playRecorded', deviceId, epoch: atMs, profile })
  }

  /** The page asks for another position. */
  private moves(): void {
    this.isMoving = false
    this.givesUpClimb()
    this.auto?.moved()
  }

  private startDrag(dragId: string | undefined): void {
    if (this.drag !== null) return
    this.moves()
    this.steps = []
    this.begin('scrubStart', null, undefined, { dragId })
    this.drag = {
      id: dragId,
      beganIn: this.onScreen,
      asked: [],
      refusal: null,
      gapSaid: undefined,
      isGapLogged: false,
      isFailureSaid: false,
      hasPicture: false,
    }
    this.goesOn()
    this.send({ t: 'setProfile', profile: this.playable(LOWEST, this.positionMs) })
    this.send({ t: 'scrubStart', ...(dragId === undefined ? {} : { dragId }) })
  }

  private moveFinger(command: FingerAt): void {
    const { drag } = this
    if (drag === null) {
      return this.answer('scrubTo', NO_DRAG, 'no drag was started', command.cmd)
    }
    if (drag.refusal !== null) {
      return this.input.events.refused('scrubTo', drag.refusal, command.cmd)
    }
    this.pace.take(command)
  }

  private fingerAt({ atMs, mode, velocity, cmd }: FingerAt): void {
    const { attempt, drag } = this
    if (attempt !== null) {
      attempt.askedMs = atMs
      attempt.cmd = cmd
    }
    if (drag !== null) drag.asked = [...drag.asked, { atMs, cmd }].slice(-ASKED_KEPT)
    const hint = mode === undefined || velocity === undefined ? {} : { m: mode, v: velocity }
    this.send({ t: 'scrubTo', epoch: atMs, ...hint })
  }

  private setSpeed(rate: number, cmd: number | undefined): void {
    if (clampPlaybackRate(rate) !== rate) {
      const detail = `the timeline does not play at ${String(rate)}x`
      return this.answer('setRate', NOT_DONE, detail, cmd)
    }
    this.speed = rate
    this.speedAsk = { command: 'setRate', cmd }
    this.applyRate()
  }

  private resume(cmd: number | undefined): void {
    // The steps that still wait would stand it still again after this.
    this.steps = []
    const isPaused = this.isPaused
    this.isPaused = false
    if (this.isStopped) return this.play('resume', this.positionMs, numbered(cmd))
    // It runs, or will: the number of a speed that waits stays the one that is answered.
    if (!isPaused) return
    this.speedAsk = { command: 'resume', cmd }
    this.applyRate()
  }

  private step({ dir, cmd }: Step): void {
    if (this.drag !== null) return this.answer('step', NOT_DONE, 'a drag is going on', cmd)
    this.isPaused = true
    if (this.isStopped) this.play('step', this.positionMs, numbered(cmd))
    this.applyRate()
    if (this.attempt?.isDone === false) this.steps = [...this.steps, { dir, cmd }]
    else this.sendStep({ dir, cmd })
  }

  private sendStep({ dir, cmd }: Step): void {
    if (this.stepping.begins(cmd)) this.send({ t: 'stepFrame', dir })
  }

  // ── The speed ─────────────────────────────────────────────────────────────

  private get targetRate(): number {
    return this.isPaused ? 0 : this.speed
  }

  /**
   * To stand still is done at once. To move goes to the position again, so while another position is
   * looked up, or the finger is down, it waits for the picture there.
   */
  private applyRate(): void {
    const rate = this.targetRate
    if (this.isStopped) return this.input.events.state('paused')
    if (rate === this.rateNow) return this.hasThatSpeed()
    if (rate !== 0 && (this.drag !== null || this.attempt?.isDone === false)) return
    if (rate !== 0) {
      const { command, cmd } = this.speedAsk ?? { command: 'setRate', cmd: undefined }
      this.begin(command, this.positionMs, cmd, { isSpeed: true })
    }
    this.speedAsk = null
    this.setRateNow(rate)
  }

  /** Nothing begins. A run that is on its way with this speed answers the newest one that asked. */
  private hasThatSpeed(): void {
    const { attempt, speedAsk } = this
    this.speedAsk = null
    if (speedAsk === null || attempt === null || attempt.isDone || !attempt.isSpeed) return
    attempt.command = speedAsk.command
    attempt.cmd = speedAsk.cmd
  }

  private setRateNow(rate: number): void {
    if (rate !== this.rateNow) {
      this.rateNow = rate
      this.send({ t: 'setRate', rate })
    }
    this.hearSpeed()
  }

  /** What stood still moves again, at the speed the page chose last. */
  private goesOn(): void {
    if (this.isStopped) {
      this.speedAsk = null
      this.setRateNow(this.targetRate)
    }
    this.isStopped = false
    this.hearSpeed()
  }

  private hearSpeed(): void {
    this.sound.plays(!this.isStopped && this.drag === null && this.rateNow === 1)
  }

  // ── The quality ───────────────────────────────────────────────────────────

  /** A picture that is in memory, else the smallest one: a better one follows. */
  private soonest(atMs: number): string {
    const isThere = this.from.cache().covering(this.wanted, atMs) !== null
    return this.playable(isThere ? this.wanted : LOWEST, atMs)
  }

  /** This quality, or the nearest to the wanted one that is not known to be unplayable there. */
  private playable(profile: string, atMs: number | null): string {
    if (atMs === null || this.codecs.against(profile, atMs) === null) return profile
    const others = profileSearchOrder(this.wanted)
    return others.find((other) => this.codecs.against(other, atMs) === null) ?? profile
  }

  /** What the page chose. "Automatic" begins with what is shown. */
  private choose(profile: MediaQuality): void {
    this.auto?.close()
    this.auto = null
    if (profile !== 'auto') {
      this.named = profile
      return
    }
    const shown = this.reader?.profile
    this.auto = this.automatic(shown !== undefined && isProfile(shown) ? shown : LOWEST)
  }

  private automatic(start: CamProfile): AutoQuality {
    const { stream, deviceId, link, logger, view } = this.input
    return new AutoQuality({
      ...{ stream, deviceId, link, logger, start, isTile: isTile({ view }) },
      look: (at) => this.quality.at(at),
      speed: () => this.speed,
      go: (to) => this.change(to),
      told: () => {
        if (this.reader?.isAnnounced === true) this.sayServed(this.reader)
      },
    })
  }

  private get wanted(): CamProfile {
    return this.auto?.wanted ?? this.named
  }

  /**
   * The player goes to another quality by itself. That begins a run of its own, so a command that
   * waits for its picture comes first: it would never be answered. Only a position overtakes one.
   */
  private change(to: CamProfile): void {
    if (this.attempt?.isDone === false || !this.stepping.isIdle) {
      this.waits = to
      return
    }
    this.play('setProfile', this.positionMs, { first: to, back: this.backTo(null), isOwn: true })
  }

  /** A picture is there, in this quality: a better one may follow. */
  private goOnFrom({ profile }: Reader): void {
    const { waits } = this
    this.waits = null
    if (this.auto !== null) {
      if (isProfile(profile)) this.auto.landed(profile, waits !== null)
    } else if (waits !== null) this.change(waits)
    else if (profile !== this.wanted) this.climb.after(this.wanted)
    else this.climbKbps = 0
  }

  private stepDone(reader: Reader): void {
    this.stepping.done()
    if (this.waits !== null && this.stepping.isIdle && this.attempt?.isDone !== false) {
      this.goOnFrom(reader)
    }
  }

  /** What the player wanted by itself was about what was shown until now. */
  private givesUpClimb(): void {
    this.climb.cancel()
    this.waits = null
    this.climbKbps = 0
  }

  private async warmQuality(to: CamProfile): Promise<Warmed> {
    const there = await this.quality.at(to)
    if (there.is === 'there') this.climbKbps = there.kbps
    if (there.is !== 'unplayable') return there.is
    // The picture there is goes on. The page is asked once, and its answer starts this again.
    if (there.askAbout !== null) {
      const refusal = { reason: 'codec-unasked', codec: there.askAbout } as const
      this.logRefusal('setProfile', refusal, 'a better quality waits for the device')
      this.input.events.refused('setProfile', { ...refusal, fallback: false })
    }
    return 'unplayable'
  }

  private async warmNewest(): Promise<void> {
    const { reading, cache, isFast } = this.from
    this.isWarming = true
    try {
      while (this.warmNext !== null && !this.closed) {
        const atMs = this.warmNext
        this.warmNext = null
        if (isFast()) await reading.warm?.(cache(), this.playable(LOWEST, atMs), atMs)
      }
    } finally {
      this.isWarming = false
    }
  }

  // ── What the timeline is built from ───────────────────────────────────────

  private async locate(args: Parameters<RecordedAccess['locate']>[0]): Promise<LocateResult> {
    const place = await this.from.locate(args)
    if (place.kind === 'gap') {
      const { epochMs: atMs } = args
      const known = this.edge?.atMs === atMs ? this.edge.nextMs : null
      const next = [known, place.nearestEdgeMs].filter((ms) => ms !== null)
      this.edge = { atMs, nextMs: next.length === 0 ? null : Math.min(...next) }
    }
    return place
  }

  /** For the choice of a quality: one the device cannot play there is one without footage. */
  private async locatePlayable(
    args: Parameters<RecordedAccess['locate']>[0],
  ): Promise<LocateResult> {
    if (this.codecs.against(args.profile, args.epochMs) === null) return this.locate(args)
    return { kind: 'gap', nearestEdgeMs: null }
  }

  private makeFeeder(profile: string): RecordedFeeder {
    const { deviceId, events } = this.input
    const { readBytes, reading, cache, isFast, onLog } = this.from
    const reader: Reader = {
      profile,
      isBlocked: false,
      isAnnounced: false,
      overtaken: null,
      lastEpochMs: -Infinity,
    }
    this.reader = reader
    const isCurrent = (): boolean => !this.closed && this.reader === reader
    return new RecordedFeeder({
      deviceId,
      profile,
      locate: (args) => this.locate(args),
      readBytes,
      ...(reading.readGop === undefined ? {} : { readGop: reading.readGop }),
      demux: reading.demux,
      demuxTally: reading.demuxTally,
      // Read also while nobody listens: whoever asks for it then hears it at once.
      demuxAudio: async (bytes) => (this.rateNow === 1 ? readFragmentSound(bytes) : []),
      onStepDone: () => {
        if (isCurrent()) this.stepDone(reader)
      },
      fragmentCache: cache(),
      // One picture per position: what lies between two of them is not shown.
      seekAnimation: { maxStills: 0 },
      mayReadAhead: isFast,
      sink: {
        pushAccessUnit: () => {},
        pushPlacedUnit: (unit) => {
          if (isCurrent()) this.unit(reader, unit)
        },
        pushPlacedSound: (sound) => {
          if (isCurrent() && !reader.isBlocked && reader.overtaken !== 'arrived') {
            this.sound.take(sound)
          }
        },
        ready: () => (isCurrent() ? events.ready() : null),
      },
      onState: (transition) => {
        if (isCurrent()) this.state(reader, transition)
      },
      onPosition: (epochMs, seq) => {
        if (isCurrent()) this.position(reader, epochMs, seq)
      },
      onScrubTierMiss: (miss) => {
        if (isCurrent()) this.tierSearch = this.searchTier(miss)
      },
      onScrubNoFootage: (epochMs, nextMs) => {
        void this.tierSearch.then(() => {
          if (isCurrent()) this.nothingUnderFinger(epochMs, nextMs)
        })
      },
      onScrubFailed: (epochMs, reason) => {
        if (isCurrent()) this.fingerFailed(epochMs, reason)
      },
      onLog: (message, data) => onLog(message, { profile, ...data }),
    })
  }

  // ── What the timeline says ────────────────────────────────────────────────

  private unit(reader: Reader, unit: PlacedUnit): void {
    if (reader.overtaken !== null && unit.cut !== null) reader.overtaken = 'arrived'
    if (reader.overtaken === 'arrived') return
    // What lies between two positions of the finger is not shown.
    if (unit.role === 'travel' || (reader.isBlocked && !unit.keyframe)) return
    const { epochMs, keyframe, role } = unit
    const data = asBuffer(unit.data)
    const codec = codecOf(unit.codec)
    const isReordered = unit.cut === null && !keyframe && epochMs < reader.lastEpochMs
    const refusal = isReordered
      ? ({ reason: 'codec-unsupported', codec } as const)
      : keyframe
        ? this.codecs.judge(data, codec)
        : null
    reader.lastEpochMs = epochMs
    if (refusal !== null) {
      if (reader.isBlocked) return
      reader.isBlocked = true
      const { attempt } = this
      // After the reader is done with this picture: another quality takes its place.
      queueMicrotask(() => {
        if (attempt === this.attempt && this.reader === reader) {
          this.cannotPlay(reader, epochMs, refusal)
        }
      })
      return
    }
    if (reader.isBlocked) return
    this.announce(reader)
    if (role !== 'prime') this.positionMs = epochMs
    const { drag } = this
    const waitsItsTurn = unit.cut === 'scrub' && drag?.hasPicture === true
    if (drag !== null) {
      drag.gapSaid = undefined
      drag.hasPicture = true
    }
    if (role !== 'prime' || unit.cut !== null) this.sound.picture(epochMs, unit.cut !== null)
    const begins = unit.cut === null ? null : waitsItsTurn ? 'in-turn' : 'now'
    const rate = unit.rate === 0 ? this.speed : unit.rate
    const answers = begins === null ? {} : numbered(this.answeredBy(unit))
    this.input.events.unit({ data, codec, keyframe, epochMs, rate, role, begins, ...answers })
  }

  /** The number of the command that the run of this picture answers, once. */
  private answeredBy({ askedMs }: PlacedUnit): number | undefined {
    const { attempt, drag } = this
    if (drag !== null) {
      return drag.asked.findLast(({ atMs }) => atMs === askedMs)?.cmd
    }
    if (attempt === null || attempt.isDone) return this.stepping.answers()
    const { cmd } = attempt
    attempt.cmd = undefined
    return cmd
  }

  private announce(reader: Reader): void {
    if (reader.isAnnounced) return
    reader.isAnnounced = true
    if (isProfile(reader.profile)) this.onScreen = reader.profile
    this.sayServed(reader)
  }

  private sayServed({ profile, lastEpochMs }: Reader): void {
    const served = isProfile(profile) ? profile : null
    const isInstead = this.codecs.against(this.wanted, lastEpochMs) !== null
    this.input.events.served({
      served,
      codecPath: isInstead && profile !== this.wanted ? 'lower-stream' : 'as-is',
      reduced: null,
      ...(this.auto === null || served === null ? {} : { auto: this.auto.stateOf(served) }),
    })
  }

  private state(reader: Reader, { to, reason }: FeederStateTransition): void {
    const { events } = this.input
    if (to === 'loading') reader.overtaken = null
    // The old place is reached, or ends, or fails: only a pause is still about what is shown.
    if (reader.isBlocked || (reader.overtaken !== null && reason !== 'rate-zero')) return
    this.isMoving = to === 'playing'
    this.auto?.plays(this.isMoving)
    switch (to) {
      case 'loading':
        return events.state('loading')
      case 'playing':
      case 'paused':
        events.state(to)
        // A pause while a position is looked up: the picture there comes later.
        if (reason !== 'rate-zero') this.landed(reader)
        return
      case 'gap':
        return this.nothingThere()
      case 'ended':
        return this.ended()
      case 'error':
        return this.failed(reason)
    }
  }

  private ended(): void {
    const { attempt } = this
    this.standsStill()
    this.input.events.ended(attempt?.isDone === false ? attempt.cmd : undefined)
  }

  /** Nothing is left to play here: no quality is looked for any more. */
  private standsStill(): void {
    this.isStopped = true
    this.givesUpClimb()
    this.auto?.rests()
    this.hearSpeed()
  }

  private position(reader: Reader, epochMs: number, seq: number | undefined): void {
    if (reader.overtaken === 'arrived') return seq === undefined ? undefined : this.settled(seq)
    this.positionMs = epochMs
    this.timeline._emitPosition(epochMs, seq)
    if (seq === undefined) return
    this.pace.shown()
    if (reader.isBlocked) return this.settled(seq)
    this.input.events.pushed(seq)
    if (this.attempt?.isDone === false) this.logOpening()
  }

  private landed(reader: Reader): void {
    if (this.attempt?.isDone === false) this.logOpening()
    this.applyRate()
    const steps = this.steps
    this.steps = []
    for (const step of steps) this.sendStep(step)
    this.goOnFrom(reader)
  }

  private nothingThere(): void {
    const { attempt } = this
    const refused = attempt === null ? null : this.refusalOf(attempt)
    // There is footage, and it is not for this device.
    if (refused !== null) return this.refuseAttempt(refused, 'no quality can be played')
    const atMs = attempt?.askedMs ?? this.positionMs ?? 0
    const nextMs = this.edge?.atMs === atMs ? this.edge.nextMs : null
    this.standsStill()
    this.positionMs = atMs
    this.sayGap(atMs, nextMs, attempt?.command ?? null, attempt?.isDone ? undefined : attempt?.cmd)
    this.input.events.state('paused')
    if (attempt !== null) attempt.isDone = true
  }

  private nothingUnderFinger(atMs: number, readerNextMs: number | null): void {
    const { drag } = this
    if (drag === null || drag.refusal !== null) return
    const nextMs = this.edge?.atMs === atMs ? this.edge.nextMs : readerNextMs
    if (drag.gapSaid === nextMs) return
    drag.gapSaid = nextMs
    if (!drag.isGapLogged) this.logGap(atMs, nextMs, 'scrubTo')
    drag.isGapLogged = true
    this.gaps += 1
    // The reader may have looked a little ahead of the finger: then it is the newest position.
    const asked = drag.asked.findLast((position) => position.atMs === atMs) ?? drag.asked.at(-1)
    this.input.events.gap(atMs, nextMs, asked?.cmd)
  }

  /** Once in a drag, and only while it has shown nothing: else the last picture stays, as it does. */
  private fingerFailed(atMs: number, reason: string): void {
    const { drag } = this
    if (drag === null || drag.refusal !== null || drag.hasPicture || drag.isFailureSaid) return
    drag.isFailureSaid = true
    const asked = drag.asked.findLast((position) => position.atMs === atMs)
    this.answer('scrubTo', FAILED, reason, asked?.cmd)
  }

  private async searchTier(miss: ScrubTierMiss, options?: ScrubTierMissOptions): Promise<void> {
    try {
      await this.timeline.handleScrubTierMiss(miss, options)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      this.from.onLog('scrub-feeder: tier fallback failed', { epochMs: miss.epochMs, error })
    }
  }

  private failed(reason: string): void {
    const { attempt } = this
    this.halt()
    // It moved, and stopped: what the page asked for was answered long ago.
    const isAnswer = attempt?.isDone === false
    if (attempt !== null) attempt.isDone = true
    // Also when it was shown already: it begins with what is in memory, and is read after that.
    if (attempt !== null && attempt.back !== null) {
      return this.goBack(attempt.back, reason, isAnswer)
    }
    if (!isAnswer) return this.answer('resume', FAILED, reason, undefined)
    this.answer(attempt.command, FAILED, reason, attempt.cmd)
  }

  /** The quality that was shown goes on. When not even that can be read, `resume` is refused. */
  private goBack({ profile, wanted }: Back, reason: string, isAnswer: boolean): void {
    if (wanted === null || !isAnswer) {
      if (this.auto === null) this.climb.failed(this.wanted)
      else this.auto.failed(this.wanted, profile)
    } else {
      this.choose(wanted)
      this.answer('setProfile', FAILED, reason, undefined)
    }
    if (!this.closed) this.play('resume', this.positionMs, { first: profile, isOwn: true })
  }

  // ── A recording the device cannot play ────────────────────────────────────

  private cannotPlay(reader: Reader, atMs: number, refusal: CodecRefusal): void {
    const { attempt, drag } = this
    if (attempt === null) return
    const isKnown = attempt.refused.has(reader.profile)
    attempt.refused.set(reader.profile, refusal)
    this.codecs.refuse(reader.profile, atMs, refusal)
    if (isKnown) {
      return this.refuseAttempt(this.refusalOf(attempt) ?? refusal, 'no quality can be played')
    }
    if (drag !== null) {
      void this.searchTier({ epochMs: atMs, dragId: drag.id }, { isUnplayable: true }).then(() => {
        // Still the same reader: there is no other quality here.
        if (this.reader === reader && this.drag === drag && !this.closed) {
          this.refuseAttempt(refusal, 'no quality can be played')
        }
      })
      return
    }
    const next = this.playable(this.wanted, atMs)
    if (this.codecs.against(next, atMs) !== null) {
      return this.refuseAttempt(this.refusalOf(attempt) ?? refusal, 'no quality can be played')
    }
    const { deviceId } = this.input
    const epoch = attempt.isDone ? atMs : (attempt.askedMs ?? atMs)
    this.send({ t: 'playRecorded', deviceId, epoch, profile: next })
  }

  /**
   * One that only has to be asked about comes first, the wanted quality before the others: the page
   * can answer it. Else what was said of the wanted quality.
   */
  private refusalOf({ refused }: Attempt): CodecRefusal | null {
    const wanted = refused.get(this.wanted)
    const all = [...(wanted === undefined ? [] : [wanted]), ...refused.values()]
    return all.find(({ reason }) => reason === 'codec-unasked') ?? all[0] ?? null
  }

  private refuseAttempt({ reason, codec }: CodecRefusal, detail: string): void {
    const { attempt, drag } = this
    if (attempt === null) return
    const refusal: OpenRefusal = { reason, codec, fallback: false }
    this.halt()
    if (drag !== null) drag.refusal = refusal
    attempt.isDone = true
    this.answer(attempt.command, refusal, detail, attempt.cmd)
  }

  // ── Small things ──────────────────────────────────────────────────────────

  private begin(
    command: RecordedAsk,
    askedMs: number | null,
    cmd: number | undefined,
    { dragId, back = null, isSpeed = false }: BeginOptions = {},
  ): void {
    const { bytes, ms } = this.from.lane
    const from = { at: performance.now(), bytes, ms }
    this.stepping.forget()
    const refused = new Map<string, CodecRefusal>()
    this.attempt = { command, askedMs, cmd, dragId, back, from, refused, isSpeed, isDone: false }
  }

  /** Reads nothing more, and keeps the position. */
  private halt(): void {
    this.isStopped = true
    this.climb.stop()
    this.waits = null
    this.isMoving = false
    this.auto?.rests()
    this.pace.forget()
    this.steps = []
    this.reader = null
    this.hearSpeed()
    this.send({ t: 'goLive' })
  }

  private send(message: ControlMessage): void {
    if (this.closed) return
    this.timeline.handleControl(message).catch((err: unknown) => {
      if (this.closed) return
      this.failed(err instanceof Error ? err.message : String(err))
    })
  }

  private answer(
    command: RecordedAsk,
    refusal: OpenRefusal,
    detail: string,
    cmd: number | undefined,
  ): void {
    this.logRefusal(command, refusal, detail)
    this.input.events.refused(command, refusal, cmd)
  }

  private logOpening(): void {
    const { attempt, reader } = this
    if (attempt === null) return
    attempt.isDone = true
    if (attempt.isSpeed) return
    this.opened += 1
    this.log(`media stream shows a ${this.noun}`, attempt.command, {
      atMs: this.positionMs === null ? null : Math.round(this.positionMs),
      profile: reader?.profile ?? null,
    })
  }

  private logRefusal(
    command: RecordedAsk,
    { reason, codec }: Pick<OpenRefusal, 'reason' | 'codec'>,
    detail: string,
  ): void {
    this.refusals += 1
    this.log(`media stream: a ${this.noun} is refused`, command, {
      reason,
      codec: codec ?? null,
      detail,
    })
  }

  private sayGap(
    atMs: number,
    nextMs: number | null,
    command: RecordedAsk | null,
    cmd: number | undefined,
  ): void {
    this.gaps += 1
    this.logGap(atMs, nextMs, command)
    this.input.events.gap(atMs, nextMs, cmd)
  }

  private logGap(atMs: number, nextAtMs: number | null, command: RecordedAsk | null): void {
    const reason = 'no footage within two minutes'
    this.log('media stream: nothing was recorded there', command, { atMs, nextAtMs, reason })
  }

  private get noun(): string {
    return this.from.noun ?? 'recording'
  }

  /** Every line says what it cost since the command: the time, and what was read. */
  private log(message: string, command: RecordedAsk | null, facts: Record<string, unknown>): void {
    const { stream, deviceId, logger } = this.input
    const { lane } = this.from
    const { attempt } = this
    const from = attempt?.from ?? { at: performance.now(), bytes: lane.bytes, ms: lane.ms }
    logger.info(message, {
      tags: { deviceId },
      meta: {
        ...{ stream, command, askedMs: attempt?.askedMs ?? null, ...facts },
        waitedMs: Math.round(performance.now() - from.at),
        readBytes: lane.bytes - from.bytes,
        readMs: lane.ms - from.ms,
        ...(attempt?.dragId === undefined ? {} : { dragId: attempt.dragId }),
      },
    })
  }
}
