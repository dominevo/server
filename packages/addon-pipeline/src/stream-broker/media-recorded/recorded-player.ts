import type { CamProfile, MediaAccept, MediaQuality } from '@dominevo/types'
import type {
  OpenRefusal,
  RecordedAsk,
  RecordedCommand,
  RecordedPlayer,
  RecordedPlayInput,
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
import { TimelineSession } from '../recorded/timeline-session.js'
import { Climb } from './climb.js'
import type { MemoryWindow } from './memory-windows.js'
import { PositionPace } from './position-pace.js'
import type { ReadLane } from './read-turns.js'
import { type CodecRefusal, RecordedCodecs } from './recorded-codecs.js'

/** What the player reads through; its viewer made it for this stream. */
export interface PlayerReading {
  readonly locate: RecordedAccess['locate']
  readonly readBytes: RecordedAccess['readBytes']
  readonly reading: RecordedReading
  readonly lane: ReadLane
  readonly window: MemoryWindow
  /** Ends the reads and gives the memory back. */
  readonly release: () => void
  /** `false`: the disk is slow, and nothing is read that nobody waits for. */
  readonly isFast: () => boolean
  /** The lines of the reader itself, within their own budget. */
  readonly onLog: (message: string, data: Record<string, unknown>) => void
}

/** The newest command that moves the pointer. One that is overtaken gets no answer. */
interface Attempt {
  readonly command: RecordedAsk
  /** `null` until the finger is somewhere. */
  askedMs: number | null
  readonly dragId: string | undefined
  readonly from: { readonly at: number; readonly bytes: number; readonly ms: number }
  /** The qualities that were looked at and cannot be played, with the reason. */
  readonly refused: Map<string, CodecRefusal>
  /** It landed, or was answered in another way. */
  isDone: boolean
}

interface Drag {
  readonly id: string | undefined
  /** Why nothing is shown for the rest of it. */
  refusal: OpenRefusal | null
  /** Where footage goes on, as the page was told last; `undefined`: a picture was shown since. */
  gapSaid: number | null | undefined
  isGapLogged: boolean
  /** A picture of it left already: until then what waits is of the time before the drag. */
  hasPicture: boolean
}

/** One feeder of the timeline, as this host sees it. */
interface Reader {
  readonly profile: string
  /** Its pictures cannot be played by this device: none leaves. */
  isBlocked: boolean
  isAnnounced: boolean
  lastEpochMs: number
}

type FingerAt = Extract<RecordedCommand, { t: 'scrubTo' }>

const LOWEST = 'low'
const FAILED: OpenRefusal = { reason: 'source-unavailable', fallback: false }
const NOT_DONE: OpenRefusal = { reason: 'command-unsupported', fallback: false }
const NO_DRAG: OpenRefusal = { reason: 'bad-request', fallback: false }

const isProfile = (word: string): word is CamProfile =>
  word === 'high' || word === 'mid' || word === 'low'

const bufferOf = ({ buffer, byteOffset, byteLength }: Uint8Array): Buffer =>
  Buffer.from(buffer, byteOffset, byteLength)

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
  private wanted: CamProfile
  private attempt: Attempt | null = null
  private drag: Drag | null = null
  private reader: Reader | null = null
  /** Nothing moves by itself: `resume` has to go to the position again. */
  private isStopped = true
  private isPaused = false
  private speed = 1
  /** The speed the timeline has, 0 while it is paused. */
  private rateNow = 1
  private steps: readonly (1 | -1)[] = []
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
    this.wanted = qualityOf(profile)
    this.codecs = new RecordedCodecs(accept)
    this.pace = new PositionPace((at) => this.fingerAt(at))
    this.climb = new Climb({
      warm: (to) => this.warmQuality(to),
      go: (to) => this.play('setProfile', this.positionMs, to),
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
      makeFeeder: (quality) => this.makeFeeder(quality),
      onLog: from.onLog,
    })
  }

  open(atMs: number): void {
    this.play('open', atMs)
  }

  command(command: RecordedCommand): boolean {
    switch (command.t) {
      case 'seek':
        this.play('seek', command.atMs)
        return true
      case 'scrubStart':
        this.startDrag(command.dragId)
        return true
      case 'scrubTo':
        this.moveFinger(command)
        return true
      case 'scrubCommit':
        this.endDrag(command.atMs, command.dragId)
        return true
      case 'setRate':
        this.setSpeed(command.rate)
        return true
      case 'pause':
        this.isPaused = true
        this.applyRate()
        return true
      case 'resume':
        this.isPaused = false
        if (this.isStopped) this.play('resume', this.positionMs)
        else this.applyRate()
        return true
      case 'step':
        this.step(command.dir)
        return true
    }
  }

  warm(atMs: number): void {
    this.warmNext = atMs
    if (!this.isWarming) void this.warmNewest()
  }

  setProfile(profile: MediaQuality): void {
    this.wanted = qualityOf(profile)
    this.climb.cancel()
    if (this.isStopped || this.drag !== null) return
    if (this.attempt?.isDone === false) return
    if (this.reader?.profile !== this.wanted) {
      this.play('setProfile', this.positionMs, this.wanted)
    }
  }

  answered(accept: MediaAccept): void {
    this.codecs.answered(accept)
    this.climb.retry()
  }

  settled(seq: number): void {
    this.send({ t: 'scrubAck', seq })
  }

  stop(): void {
    this.halt()
    this.drag = null
    this.attempt = null
  }

  close(): Readonly<Record<string, unknown>> {
    this.closed = true
    this.climb.cancel()
    this.pace.forget()
    this.warmNext = null
    this.timeline.dispose()
    const { lane, release } = this.from
    release()
    const { opened, refusals, gaps } = this
    return { recorded: { opened, refusals, gaps, readBytes: lane.bytes, readMs: lane.ms } }
  }

  // ── What the page asks ────────────────────────────────────────────────────

  /** @param first the quality to begin with; without it the one that is there soonest. */
  private play(
    command: RecordedAsk,
    atMs: number | null,
    first?: CamProfile,
    dragId?: string,
  ): void {
    if (atMs === null) return this.answer(command, FAILED, 'there is no position yet')
    const wasDrag = this.drag !== null
    this.pace.forget()
    this.climb.cancel()
    this.drag = null
    this.steps = []
    this.begin(command, atMs, dragId)
    if (this.isStopped) this.setRateNow(this.targetRate)
    this.isStopped = false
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

  private startDrag(dragId: string | undefined): void {
    if (this.drag !== null) return
    this.climb.cancel()
    this.steps = []
    this.begin('scrubStart', null, dragId)
    this.drag = {
      id: dragId,
      refusal: null,
      gapSaid: undefined,
      isGapLogged: false,
      hasPicture: false,
    }
    if (this.isStopped) this.setRateNow(this.targetRate)
    this.isStopped = false
    this.send({ t: 'setProfile', profile: this.playable(LOWEST, this.positionMs) })
    this.send({ t: 'scrubStart', ...(dragId === undefined ? {} : { dragId }) })
  }

  private moveFinger(command: FingerAt): void {
    if (this.drag === null) return this.answer('scrubTo', NO_DRAG, 'no drag was started')
    if (this.drag.refusal !== null) {
      return this.input.events.refused('scrubTo', this.drag.refusal)
    }
    this.pace.take(command)
  }

  private fingerAt({ atMs, mode, velocity }: FingerAt): void {
    if (this.attempt !== null) this.attempt.askedMs = atMs
    const hint = mode === undefined || velocity === undefined ? {} : { m: mode, v: velocity }
    this.send({ t: 'scrubTo', epoch: atMs, ...hint })
  }

  private endDrag(atMs: number, dragId: string | undefined): void {
    this.play('scrubCommit', atMs, undefined, dragId ?? this.drag?.id)
  }

  private setSpeed(rate: number): void {
    if (clampPlaybackRate(rate) !== rate) {
      return this.answer('setRate', NOT_DONE, `the timeline does not play at ${String(rate)}x`)
    }
    this.speed = rate
    this.applyRate()
  }

  private step(dir: 1 | -1): void {
    if (this.drag !== null) return this.answer('step', NOT_DONE, 'a drag is going on')
    this.isPaused = true
    if (this.isStopped) this.play('step', this.positionMs)
    this.applyRate()
    if (this.attempt?.isDone === false) this.steps = [...this.steps, dir]
    else this.send({ t: 'stepFrame', dir })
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
    if (rate === this.rateNow) return
    if (rate !== 0 && (this.drag !== null || this.attempt?.isDone === false)) return
    if (rate !== 0) this.begin('setRate', this.positionMs)
    this.setRateNow(rate)
  }

  private setRateNow(rate: number): void {
    if (rate === this.rateNow) return
    this.rateNow = rate
    this.send({ t: 'setRate', rate })
  }

  // ── The quality ───────────────────────────────────────────────────────────

  /** A picture that is in memory, else the smallest one: a better one follows. */
  private soonest(atMs: number): string {
    const isThere = this.from.window.cache.covering(this.wanted, atMs) !== null
    return this.playable(isThere ? this.wanted : LOWEST, atMs)
  }

  /** This quality, or the nearest to the wanted one that is not known to be unplayable there. */
  private playable(profile: string, atMs: number | null): string {
    if (atMs === null || this.codecs.against(profile, atMs) === null) return profile
    const others = profileSearchOrder(this.wanted)
    return others.find((other) => this.codecs.against(other, atMs) === null) ?? profile
  }

  /** @returns whether the pictures of this quality are there, and this device can play them. */
  private async warmQuality(to: CamProfile): Promise<boolean> {
    const { deviceId, events } = this.input
    const { reading, window, isFast } = this.from
    const atMs = this.positionMs
    if (this.closed || atMs === null || reading.warm === undefined || !isFast()) return false
    if (window.cache.covering(to, atMs) === null) {
      const place = await this.from.locate({ deviceId, profile: to, epochMs: atMs })
      if (this.closed || place.kind !== 'segment') return false
      await reading.warm(window.cache, to, atMs)
    }
    const first = window.cache.covering(to, atMs)?.aus[0]
    if (this.closed || first === undefined) return false
    const refusal = this.codecs.judge(bufferOf(first.data), codecOf(first.codec))
    if (refusal === null) return true
    this.codecs.refuse(to, atMs, refusal)
    // The picture there is goes on. The page is asked once, and its answer starts this again.
    if (refusal.reason === 'codec-unasked') {
      this.logRefusal('setProfile', refusal, 'a better quality waits for the device')
      events.refused('setProfile', { ...refusal, fallback: false })
    }
    return false
  }

  private async warmNewest(): Promise<void> {
    const { reading, window, isFast } = this.from
    this.isWarming = true
    try {
      while (this.warmNext !== null && !this.closed) {
        const atMs = this.warmNext
        this.warmNext = null
        if (isFast()) await reading.warm?.(window.cache, this.playable(LOWEST, atMs), atMs)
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
    const { readBytes, reading, window, isFast, onLog } = this.from
    const reader: Reader = {
      profile,
      isBlocked: false,
      isAnnounced: false,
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
      fragmentCache: window.cache,
      // One picture per position: what lies between two of them is not shown.
      seekAnimation: { maxStills: 0 },
      mayReadAhead: isFast,
      sink: {
        pushAccessUnit: () => {},
        pushPlacedUnit: (unit) => {
          if (isCurrent()) this.unit(reader, unit)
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
      onLog: (message, data) => onLog(message, { profile, ...data }),
    })
  }

  // ── What the timeline says ────────────────────────────────────────────────

  private unit(reader: Reader, unit: PlacedUnit): void {
    // What lies between two positions of the finger is not shown.
    if (unit.role === 'travel' || (reader.isBlocked && !unit.keyframe)) return
    const { epochMs, keyframe, role } = unit
    const data = bufferOf(unit.data)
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
    const begins = unit.cut === null ? null : waitsItsTurn ? 'in-turn' : 'now'
    const rate = unit.rate === 0 ? this.speed : unit.rate
    this.input.events.unit({ data, codec, keyframe, epochMs, rate, role, begins })
  }

  private announce(reader: Reader): void {
    if (reader.isAnnounced) return
    reader.isAnnounced = true
    const { profile } = reader
    const isInstead = this.codecs.against(this.wanted, reader.lastEpochMs) !== null
    this.input.events.served({
      served: isProfile(profile) ? profile : null,
      codecPath: isInstead && profile !== this.wanted ? 'lower-stream' : 'as-is',
      reduced: null,
    })
  }

  private state(reader: Reader, { to, reason }: FeederStateTransition): void {
    const { events } = this.input
    if (reader.isBlocked) return
    switch (to) {
      case 'loading':
        return events.state('loading')
      case 'playing':
      case 'paused':
        events.state(to)
        // A pause while a position is looked up: the picture there comes later.
        if (reason !== 'rate-zero') this.landed()
        return
      case 'gap':
        return this.nothingThere()
      case 'ended':
        this.isStopped = true
        this.climb.cancel()
        return events.ended()
      case 'error':
        return this.failed(reason)
    }
  }

  private position(reader: Reader, epochMs: number, seq: number | undefined): void {
    this.positionMs = epochMs
    this.timeline._emitPosition(epochMs, seq)
    if (seq === undefined) return
    this.pace.shown()
    if (reader.isBlocked) return this.settled(seq)
    this.input.events.pushed(seq)
    if (this.attempt?.isDone === false) this.logOpening()
  }

  private landed(): void {
    if (this.attempt?.isDone === false) this.logOpening()
    this.applyRate()
    const steps = this.steps
    this.steps = []
    for (const dir of steps) this.send({ t: 'stepFrame', dir })
    if (this.reader?.profile !== this.wanted) this.climb.after(this.wanted)
  }

  private nothingThere(): void {
    const { attempt } = this
    const refused = attempt === null ? null : this.refusalOf(attempt)
    // There is footage, and it is not for this device.
    if (refused !== null) return this.refuseAttempt(refused, 'no quality can be played')
    const atMs = attempt?.askedMs ?? this.positionMs ?? 0
    const nextMs = this.edge?.atMs === atMs ? this.edge.nextMs : null
    this.isStopped = true
    this.positionMs = atMs
    this.sayGap(atMs, nextMs, attempt?.command ?? null)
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
    this.input.events.gap(atMs, nextMs)
  }

  private async searchTier(miss: ScrubTierMiss): Promise<void> {
    try {
      await this.timeline.handleScrubTierMiss(miss)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      this.from.onLog('scrub-feeder: tier fallback failed', { epochMs: miss.epochMs, error })
    }
  }

  private failed(reason: string): void {
    const { attempt } = this
    this.halt()
    // It moved, and stopped: what the page asked for was answered long ago.
    const command = attempt === null || attempt.isDone ? 'resume' : attempt.command
    if (attempt !== null) attempt.isDone = true
    this.answer(command, FAILED, reason)
  }

  // ── A recording the device cannot play ────────────────────────────────────

  private cannotPlay(reader: Reader, atMs: number, refusal: CodecRefusal): void {
    const { attempt, drag } = this
    if (attempt === null) return
    const isKnown = attempt.refused.has(reader.profile)
    attempt.refused.set(reader.profile, refusal)
    this.codecs.refuse(reader.profile, atMs, refusal)
    if (isKnown) return this.refuseAttempt(refusal, 'no quality can be played')
    if (drag !== null) {
      void this.searchTier({ epochMs: atMs, dragId: drag.id }).then(() => {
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

  /** The quality that was asked for says it best, then one that only has to be asked about. */
  private refusalOf({ refused }: Attempt): CodecRefusal | null {
    const all = [...refused.values()]
    const unasked = all.find(({ reason }) => reason === 'codec-unasked')
    return refused.get(this.wanted) ?? unasked ?? all[0] ?? null
  }

  private refuseAttempt({ reason, codec }: CodecRefusal, detail: string): void {
    const { attempt, drag } = this
    if (attempt === null) return
    const refusal: OpenRefusal = { reason, codec, fallback: false }
    this.halt()
    if (drag !== null) drag.refusal = refusal
    attempt.isDone = true
    this.answer(attempt.command, refusal, detail)
  }

  // ── Small things ──────────────────────────────────────────────────────────

  private begin(command: RecordedAsk, askedMs: number | null, dragId?: string): void {
    const { bytes, ms } = this.from.lane
    const from = { at: performance.now(), bytes, ms }
    this.attempt = { command, askedMs, dragId, from, refused: new Map(), isDone: false }
  }

  /** Reads nothing more, and keeps the position. */
  private halt(): void {
    this.isStopped = true
    this.climb.cancel()
    this.pace.forget()
    this.steps = []
    this.reader = null
    this.send({ t: 'goLive' })
  }

  private send(message: ControlMessage): void {
    if (this.closed) return
    this.timeline.handleControl(message).catch((err: unknown) => {
      if (this.closed) return
      this.failed(err instanceof Error ? err.message : String(err))
    })
  }

  private answer(command: RecordedAsk, refusal: OpenRefusal, detail: string): void {
    this.logRefusal(command, refusal, detail)
    this.input.events.refused(command, refusal)
  }

  private logOpening(): void {
    const { attempt, reader } = this
    if (attempt === null) return
    attempt.isDone = true
    if (attempt.command === 'setRate') return
    this.opened += 1
    this.log('media stream shows a recording', attempt.command, {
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
    this.log('media stream: a recording is refused', command, {
      reason,
      codec: codec ?? null,
      detail,
    })
  }

  private sayGap(atMs: number, nextMs: number | null, command: RecordedAsk | null): void {
    this.gaps += 1
    this.logGap(atMs, nextMs, command)
    this.input.events.gap(atMs, nextMs)
  }

  private logGap(atMs: number, nextAtMs: number | null, command: RecordedAsk | null): void {
    const reason = 'no footage within two minutes'
    this.log('media stream: nothing was recorded there', command, { atMs, nextAtMs, reason })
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

/** "Automatic" in a recording is the smallest quality: nothing says yet that the link carries more. */
const qualityOf = (profile: MediaQuality): CamProfile => (profile === 'auto' ? LOWEST : profile)

const codecOf = (codec: PlacedUnit['codec']): 'h264' | 'h265' =>
  codec === 'H264' ? 'h264' : 'h265'
