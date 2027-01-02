import {
  decodePageMessage,
  encodeMediaText,
  errMsg,
  type HubMessage,
  type LiveHubSide,
  type IScopedLogger,
  type LiveProtocolDefault,
  MEDIA_FEATURES,
  type MediaByeReason,
  type MediaFeature,
  type MediaLimits,
  type MediaReachKind,
  MediaReassembler,
  type MediaTextRefused,
  type MediaValuesReach,
  PAGE_TO_HUB_KINDS,
  type PageMessage,
} from '@dominevo/types'
import { AutoStream } from './auto-stream.js'
import type { MediaCarrier } from './carrier.js'
import type { ClipViewer } from './clip-source.js'
import {
  CONTROL_WAITING_MAX,
  HELLO_MAX_MS,
  OPENING_MAX_MS,
  OPENING_WAIT_MAX_MS,
  OPENS_PER_CONNECTION_MAX,
  PEER_STALLED_MS,
} from './limits.js'
import { LineBudget } from './line-budget.js'
import { LinkMeter } from './link-meter.js'
import { LinkProbe } from './link-probe.js'
import type {
  FullPictureLater,
  LiveOpener,
  LiveOpening,
  LiveOpenRequest,
  LiveSound,
  OpeningWait,
  OpenRefusal,
  OpenRequest,
  QualitySteps,
  ServedPicture,
  SoundOnlyOpening,
} from './live-source.js'
import { type LivePicture, LiveStream } from './live-stream.js'
import { type MediaStream, numbered, type StreamCommand, type StreamEnd } from './media-stream.js'
import type { NotRewrittenLog } from './not-rewritten-log.js'
import type { RecordedViewer } from './recorded-source.js'
import { MediaScheduler } from './scheduler.js'
import { type SessionClock, systemClock } from './session-clock.js'
import { SoundLine } from './sound-line.js'
import { SoundStream } from './sound-stream.js'
import { reachKindOfStart, reachOfCommand, type StreamGate } from './stream-gate.js'
import { StreamLine } from './stream-line.js'
import { SaidOfStreams, type StreamSaid } from './stream-said.js'
import { isTalkCommand, StreamTalks, type TalkDesk, type TalkEndCause } from './stream-talks.js'
import type { StreamValueSources } from './stream-values.js'
import { judgeValues, ValueGrant } from './value-access.js'
import {
  type LivePart,
  type LivePlace,
  type OpenedLive,
  TimelineStream,
} from './timeline-stream.js'

export interface MediaSessionDeps {
  readonly carrier: MediaCarrier
  /** In force for this connection: a setting of the hub. */
  readonly limits: MediaLimits
  /** The hub's word on the live protocol when this session opened. Absent: none is said. */
  readonly liveProtocolDefault?: LiveProtocolDefault
  /** Asked for every `open`, before anything is done with the camera. */
  readonly gate: StreamGate
  readonly live: LiveOpener
  /** The page made this connection for sound alone: a stream with pictures is refused on it. */
  readonly soundAlone?: boolean
  /** The recordings, for this connection. Absent: there are none to be had here. */
  readonly recorded?: RecordedViewer
  /** The clips that providers keep, for this connection. Absent: none can be reached from here. */
  readonly clips?: ClipViewer
  /** The talk sessions of this person. Absent: nobody talks here. */
  readonly talk?: TalkDesk
  readonly logger: IScopedLogger
  /** One for all sessions: a camera is named once, however many watch it. */
  readonly notRewritten: NotRewrittenLog
  /** One for all sessions: the values of cameras. Absent: none are placed on a stream. */
  readonly values?: StreamValueSources
  /**
   * The cameras whose values the caller of this connection may read, as the hub stamped them on it
   * (D1354). `null` or absent: it reads none.
   */
  readonly valueReach?: MediaValuesReach | null
  readonly clock?: SessionClock
  /** Told of each stream that ended, with the numbers of its line in the log. Absent: nobody reads them. */
  readonly onStreamEnded?: (facts: LiveHubSide) => void
  /** Told once, when the connection ended, after the last of its streams. Absent: nobody reads it. */
  readonly onEnded?: (reason: string, detail: string | null) => void
}

/** One stream of a connection that is open, as it is now. */
export interface OpenStreamFacts {
  readonly stream: number
  readonly deviceId: number
  readonly shows: MediaReachKind
  readonly said: StreamSaid
  /** What its line in the log would say if it ended now. */
  readonly facts: Readonly<Record<string, unknown>>
}

export interface SessionSnapshot {
  /** Of the path. `null` before anything arrived. */
  readonly roundTripMs: number | null
  readonly waitingBytes: number
  readonly unconfirmedBytes: number
  readonly streams: readonly OpenStreamFacts[]
}

/** Who ended the connection: `null` when the link was lost and there is nobody to tell. */
type SessionEnd = MediaByeReason | 'carrier-lost'

/** A stream the page asked for. `media` is `null` while the opener answers. */
interface OpenStream {
  readonly deviceId: number
  readonly media: MediaStream | null
  /** What it shows now: the question a command of it is judged by. */
  readonly showing: MediaReachKind
  /** The values it asked for, and those it is given now. */
  readonly grant: ValueGrant
  /** The opener has not answered yet: the place is taken until it does, whoever still waits. */
  readonly opening: boolean
  /** Ends the wait for the opener. */
  readonly cancelDeadline: () => void
  /** Tells the opener, and what comes after it, that the stream is over. */
  readonly abort: AbortController
  /** Gives the place of this stream back. */
  readonly leave: () => void
}

const isLive = (request: OpenRequest): request is LiveOpenRequest => request.start.kind === 'live'

/** Of a stream that was opened. `null`: the opener never answered. */
const openMsOf = ({ openMs }: Readonly<Record<string, unknown>>): number | null =>
  typeof openMs === 'number' ? openMs : null

/** `reason`: as `endStream` writes it. */
const CLOSED_BY_PAGE = 'closed by the page'
const talkEndOf = (reason: string): TalkEndCause =>
  reason === CLOSED_BY_PAGE ? 'stopped' : reason === 'access-changed' ? reason : 'failed'

/**
 * One connection of one page: its streams, the order in which they send, and how it ends
 * (planning#1368). It knows no network and no right to a camera: the carrier is a {@link MediaCarrier},
 * the judge is the {@link StreamGate}.
 *
 * Whatever ends a stream or the connection goes through one place and leaves one line in the log.
 */
export class MediaSession {
  private readonly meter = new LinkMeter()
  private readonly clock: SessionClock
  private readonly scheduler: MediaScheduler
  private readonly probe: LinkProbe
  private readonly reassembler = new MediaReassembler({ accept: PAGE_TO_HUB_KINDS })
  private readonly streams = new Map<number, OpenStream>()
  /** Openers at work for streams that are over. They take a place like an open stream. */
  private abandoned = 0
  /** A stream id is used once on a connection: what is still on the way belongs to nobody else. */
  private readonly usedIds = new Set<number>()
  private readonly talks: StreamTalks
  private readonly saidOf = new SaidOfStreams()
  private readonly startedAt: number
  private readonly log: LineBudget
  /** The page introduced itself. */
  private greeted = false
  private readonly cancelHelloCheck: () => void
  /** When the peer last took something, or when something began to wait for it. */
  private takenAt = 0
  private cancelStallCheck: (() => void) | null = null
  private ended = false

  constructor(private readonly deps: MediaSessionDeps) {
    this.clock = deps.clock ?? systemClock
    this.startedAt = this.clock.now()
    this.log = new LineBudget(deps.logger, this.clock)
    this.scheduler = new MediaScheduler(this.meter, {
      send: (message) => this.toCarrier(message),
      now: () => this.clock.now(),
    })
    this.probe = new LinkProbe(this.meter, this.scheduler, this.clock)
    this.talks = new StreamTalks({
      ...{ desk: deps.talk, gate: deps.gate, clock: this.clock, logger: this.log },
      say: (message) => this.say(message),
    })
    this.cancelHelloCheck = this.clock.after(HELLO_MAX_MS, () => {
      if (!this.greeted) this.close('protocol-error', 'no hello in time')
    })
    const said = deps.liveProtocolDefault
    this.say({
      t: 'welcome',
      limits: deps.limits,
      features: this.features,
      ...(said === undefined ? {} : { liveProtocolDefault: said }),
    })
  }

  /** @param total bytes of everything sent on this carrier that reached the other side. */
  confirmed(total: number): void {
    if (this.ended || !this.meter.confirmed(total, this.clock.now())) return
    this.takenAt = this.clock.now()
    this.probe.confirmed()
    this.scheduler.pump()
    for (const { media } of this.streams.values()) media?.arrived?.()
    if (this.peerOwes) return
    this.cancelStallCheck?.()
    this.cancelStallCheck = null
  }

  receiveText(text: string): void {
    if (this.ended) return
    const decoded = decodePageMessage(text)
    if (decoded.ok) this.take(decoded.value)
    else this.notUnderstood(decoded)
  }

  receiveBinary(bytes: Uint8Array): void {
    if (this.ended) return
    const outcome = this.reassembler.take(bytes)
    if (outcome.status === 'complete') this.talks.heard(outcome.message)
    if (outcome.status !== 'refused') return
    if (outcome.reason === 'overrun' || outcome.reason === 'unreadable') {
      this.close('protocol-error', outcome.reason)
    }
  }

  /** The connection is gone, and nothing can be said to the page any more. */
  carrierLost(detail: string): void {
    this.finish('carrier-lost', detail)
  }

  /** The camera of every stream that shows one, once per stream. */
  get cameras(): readonly number[] {
    return [...this.streams.values()].flatMap((open) => (open.media ? [open.deviceId] : []))
  }

  /** The connection as it is now, for who asks about it. Nothing is changed by the question. */
  snapshot(): SessionSnapshot {
    const { roundTrip, waitingBytes, unconfirmedBytes } = this.meter
    const streams = [...this.streams].flatMap(([stream, open]) =>
      open.media === null
        ? []
        : [
            {
              stream,
              deviceId: open.deviceId,
              shows: open.media.showing ?? open.showing,
              said: this.saidOf.of(stream),
              facts: open.media.facts?.() ?? {},
            },
          ],
    )
    return { roundTripMs: roundTrip, waitingBytes, unconfirmedBytes, streams }
  }

  /** Ends the connection and tells the page why. */
  close(reason: MediaByeReason, detail?: string): void {
    this.finish(reason, detail)
  }

  private take(message: PageMessage): void {
    switch (message.t) {
      case 'hello':
        this.greeted = true
        return this.cancelHelloCheck()
      case 'ping':
        return this.say({ t: 'pong', id: message.id })
      case 'bye':
        return this.close('normal', 'the page left')
      case 'open':
        return this.open(message)
      case 'close':
        return this.endStream(message.stream, CLOSED_BY_PAGE, null)
      case 'ack':
        return this.streams.get(message.stream)?.media?.ack(message)
      default:
        return this.command(message)
    }
  }

  private command(message: StreamCommand): void {
    const open = this.streams.get(message.stream)
    // Still on its way when the stream ended: the page knows by now, or will in a moment.
    if (open === undefined && this.usedIds.has(message.stream)) return
    const { stream, t: command } = message
    const cmd = 'cmd' in message ? message.cmd : undefined
    const refuse = (reason: OpenRefusal['reason']): void =>
      this.say({ t: 'refused', stream, command, reason, fallback: false, ...numbered(cmd) })
    if (open === undefined) return refuse('bad-request')
    const showing = open.media?.showing ?? open.showing
    const { asks, shows } = reachOfCommand(command, showing)
    if (isTalkCommand(message)) {
      const live = open.media !== null && showing === 'live'
      return this.talks.command(message, { camera: open.deviceId, live })
    }
    // Silence is always given.
    const isSilence = message.t === 'setAudio' && !message.on
    if (asks !== null && !isSilence && !this.deps.gate.mayPlay(open.deviceId, asks)) {
      this.log.info('media stream command refused', {
        tags: { deviceId: open.deviceId },
        meta: { stream, command, asks, reason: 'not-found' },
      })
      // Sound is only not added to it: whether the picture may go on is judged by what asks for one.
      if (asks !== showing || message.t === 'setAudio') return refuse('not-found')
      // What it shows now is not for this person any more.
      refuse('not-found')
      if (!this.streams.has(stream)) return
      this.endStream(stream, 'access-changed', `not in the ${asks} reach any more`)
      return this.say({ t: 'ended', stream, reason: 'closed', fallback: false })
    }
    if (message.t === 'setValues') {
      if (open.media === null) return refuse('command-unsupported')
      // What is asked is kept whatever the stream shows: only live pictures of a camera have
      // values, and it is judged again when they begin.
      open.grant.ask(message.values)
      const shows = showing === 'live' && !(open.media instanceof SoundStream)
      return this.answerValues(stream, open, shows)
    }
    if (open.media?.command(message) !== true) return refuse('command-unsupported')
    if (shows !== 'live') this.talks.end(stream, 'stopped')
    if (this.streams.get(stream) === open) this.streams.set(stream, { ...open, showing: shows })
  }

  /** A command of a later version is refused by name; what is no message at all ends the connection. */
  private notUnderstood({ reason, field, stream, command, cmd }: MediaTextRefused): void {
    const known = reason === 'invalid'
    if (stream !== undefined && command !== undefined) {
      const word = known ? 'bad-request' : 'command-unsupported'
      this.say({ t: 'refused', stream, command, reason: word, fallback: false, ...numbered(cmd) })
    } else if (reason !== 'unknown-message') {
      this.close('protocol-error', known ? `invalid ${field ?? ''}` : reason)
    }
  }

  private open(request: OpenRequest): void {
    const { stream } = request
    if (!this.greeted) {
      return this.refuse(request, { reason: 'bad-request', fallback: false }, 'no hello before it')
    }
    // Refused without touching the stream that has the id now.
    if (this.usedIds.has(stream)) {
      return this.refuse(
        request,
        { reason: 'bad-request', fallback: false },
        'stream id used before',
      )
    }
    if (this.usedIds.size >= OPENS_PER_CONNECTION_MAX) {
      return this.close('ids-used-up', 'too many streams on one connection')
    }
    this.usedIds.add(stream)
    if (this.streams.size + this.abandoned >= this.deps.limits.streams) {
      return this.refuse(request, { reason: 'busy', fallback: false }, 'too many streams')
    }
    if (this.deps.soundAlone === true && request.pictures !== false) {
      const refusal = { reason: 'command-unsupported', fallback: false } as const
      return this.refuse(request, refusal, 'pictures on a connection for sound alone')
    }
    const entry = this.deps.gate.enter(request)
    if (!entry.ok) return this.refuse(request, entry.refusal, entry.detail)
    if (request.pictures === false) {
      // Only a live camera is heard without its pictures.
      if (!isLive(request) || this.deps.live.openSoundOnly === undefined) {
        entry.leave()
        const refusal = { reason: 'command-unsupported', fallback: false } as const
        return this.refuse(request, refusal, `no pictures, start in a ${request.start.kind}`)
      }
    }
    const viewer = this.viewerOf(request)
    if (viewer !== undefined) return void this.openStored(request, viewer, () => entry.leave())
    if (!isLive(request)) {
      entry.leave()
      const refusal = { reason: 'command-unsupported', fallback: true } as const
      return this.refuse(request, refusal, `start in a ${request.start.kind}`)
    }
    const abort = new AbortController()
    this.streams.set(stream, {
      deviceId: request.camera,
      media: null,
      showing: reachKindOfStart(request.start),
      grant: new ValueGrant(request.values ?? []),
      opening: true,
      cancelDeadline: () => {},
      abort,
      leave: () => entry.leave(),
    })
    this.waitForOpener(request, OPENING_MAX_MS)
    void this.openLive(request, abort.signal, () => entry.leave())
  }

  private waitForOpener(request: LiveOpenRequest, ms: number): void {
    const { stream } = request
    const open = this.streams.get(stream)
    if (open === undefined) return
    open.cancelDeadline()
    const cancelDeadline = this.clock.after(ms, () => {
      this.forget(stream)
      const refusal = { reason: 'source-unavailable', fallback: true } as const
      this.refuse(request, refusal, 'the opener did not answer')
    })
    this.streams.set(stream, { ...open, cancelDeadline })
  }

  /** Takes a stream out, and gives its place back, unless its opener is still at work. */
  private forget(stream: number): OpenStream | undefined {
    const open = this.streams.get(stream)
    if (open === undefined) return undefined
    this.streams.delete(stream)
    open.cancelDeadline()
    open.abort.abort()
    const unfinished = open.media?.unfinished?.() ?? null
    if (open.opening) this.abandoned += 1
    else if (unfinished === null) open.leave()
    else {
      this.abandoned += 1
      void unfinished.then(() => {
        this.abandoned -= 1
        open.leave()
      })
    }
    return open
  }

  /** Who has the stored pictures this stream starts in; `undefined` when nobody here does. */
  private viewerOf({ start }: OpenRequest): RecordedViewer | ClipViewer | undefined {
    if (start.kind === 'live') return undefined
    return start.kind === 'clip' ? this.deps.clips : this.deps.recorded
  }

  private async openStored(
    request: OpenRequest,
    viewer: Pick<RecordedViewer, 'profiles'>,
    leave: () => void,
  ): Promise<void> {
    const { stream, camera: deviceId } = request
    const media = this.timelineStream(request)
    const abort = new AbortController()
    const showing = reachKindOfStart(request.start)
    const cancelDeadline = (): void => {}
    const grant = new ValueGrant(request.values ?? [])
    this.streams.set(stream, {
      ...{ deviceId, media, showing, grant, opening: false, cancelDeadline, abort, leave },
    })
    this.say({ t: 'state', stream, state: 'loading' })
    // The carrier may break at any message, and then everything is closed by now.
    if (!this.streams.has(stream)) return
    // Stored pictures have no values: what was asked is kept for the live ones.
    this.answerAsked(stream, false)
    if (!this.streams.has(stream)) return
    media.awaitStored()
    if (!this.streams.has(stream)) return
    const [qualities] = await Promise.all([viewer.profiles(deviceId), this.talks.look(request)])
    if (this.streams.has(stream)) media.startStored(qualities)
  }

  private hasRecordings(camera: number): boolean {
    return this.deps.recorded !== undefined && this.deps.gate.mayPlay(camera, 'recordings')
  }

  private timelineStream(request: OpenRequest): TimelineStream {
    const { stream, camera } = request
    const { recorded, clips } = this.deps
    const lane = this.scheduler.openLane<LivePicture>()
    const say = (message: HubMessage): void => this.say(message)
    const { meter, clock, log: logger } = this
    const sound = { stream, deviceId: camera, lane, meter, logger, say }
    return new TimelineStream({
      ...{ request, lane, meter, clock, logger, say, probe: this.probe },
      othersKbps: () => this.othersKbps(stream),
      ...(recorded === undefined ? {} : { recorded }),
      ...(clips === undefined ? {} : { clips }),
      hasRecordings: () => this.hasRecordings(camera),
      fail: (end) => this.streamFailed(stream, end),
      line: new StreamLine(stream),
      soundLine: new SoundLine(sound, request.audio),
      onNotRewritten: (reason) => this.deps.notRewritten.note(camera, reason),
      openLive: (wanted, onWait, signal) => this.deps.live.open(wanted, onWait, signal),
      startLive: (wanted, opening, place) => {
        const part = this.livePart(wanted, opening, place)
        // Live pictures again, or for the first time: what was asked is judged for them.
        const begin = (): void => {
          part.begin()
          this.answerAsked(stream, true)
        }
        return { media: part.media, begin }
      },
      onLiveLeft: (live) => this.liveLeft(stream, live),
      refuseOpen: (refusal, detail) => {
        this.forget(stream)?.media?.close()
        if (detail === null) this.say({ t: 'refused', stream, command: 'open', ...refusal })
        else this.refuse(request, refusal, detail)
      },
    })
  }

  private async openLive(
    request: LiveOpenRequest,
    signal: AbortSignal,
    leave: () => void,
  ): Promise<void> {
    const { stream } = request
    const told = new Set<OpeningWait>()
    const onWait = (wait: OpeningWait): void => {
      // Said once, and only while the opener works: it does not hold its place by saying it again.
      if (told.has(wait) || this.streams.get(stream)?.opening !== true) return
      told.add(wait)
      this.waitForOpener(request, OPENING_WAIT_MAX_MS)
      this.say({ t: 'state', stream, state: wait })
    }
    let opening: LiveOpening | SoundOnlyOpening
    try {
      const opens =
        request.pictures === false && this.deps.live.openSoundOnly !== undefined
          ? this.deps.live.openSoundOnly(request, onWait, signal)
          : this.deps.live.open(request, onWait, signal)
      opening = (await Promise.all([opens, this.talks.look(request)]))[0]
    } catch (err) {
      const refusal = { reason: 'source-unavailable', fallback: true } as const
      opening = { ok: false, refusal }
      this.log.warn('media stream: the camera could not be opened', {
        tags: { deviceId: request.camera },
        meta: { stream, error: errMsg(err) },
      })
    }
    // Closed or given up while the opener was working: its line is written.
    const waiting = this.streams.get(stream)
    if (waiting === undefined) {
      this.abandoned -= 1
      leave()
      return opening.ok ? opening.release() : undefined
    }
    waiting.cancelDeadline()
    const open: OpenStream = { ...waiting, opening: false }
    this.streams.set(stream, open)
    if (!opening.ok) {
      this.forget(stream)
      return this.refuse(request, opening.refusal, 'refused by the opener')
    }
    if (!('attach' in opening)) return this.startSoundOnly(request, open, opening)
    const { auto: steps } = opening
    const starts = steps === undefined ? {} : { auto: { step: steps.start, why: 'start' } as const }
    const recorded = this.hasRecordings(request.camera)
    this.say({ t: 'opened', stream, ...opening.opened, recorded, ...starts })
    // The carrier may break at any message, and then everything is closed by now.
    if (!this.streams.has(stream)) return opening.release()
    const part =
      this.deps.recorded === undefined
        ? this.livePart(request, opening, { lane: this.scheduler.openLane(), signal })
        : this.timelineStream(request).startLive(request, opening)
    this.streams.set(stream, { ...open, media: part.media, cancelDeadline: () => {} })
    part.begin()
    // A stream with recordings was answered when its live pictures began.
    if (this.deps.recorded === undefined) this.answerAsked(stream, true)
  }

  /**
   * A stream goes on without its live pictures: nothing is held for them any more, and a stream
   * that was given values is told that it is given none. No value leaves after that answer.
   */
  private liveLeft(stream: number, live: MediaStream): void {
    if (live instanceof AutoStream && live.wasHeldAtClose) {
      this.say({ t: 'autoHold', stream, on: false })
    }
    const open = this.streams.get(stream)
    if (open !== undefined && open.grant.given.length > 0) this.answerValues(stream, open, false)
  }

  /** Answers what a stream asked for with its `open`, or since. One that asked for nothing is told nothing. */
  private answerAsked(stream: number, shows: boolean): void {
    const open = this.streams.get(stream)
    if (open !== undefined && open.grant.asked.length > 0) this.answerValues(stream, open, shows)
  }

  /**
   * Says which of the kinds a stream asked for it is given, by the stamp of the connection alone,
   * and gives them to its live pictures.
   *
   * @param shows `false`: it shows no live picture now, so every kind it may read is `not-available`.
   */
  private answerValues(stream: number, open: OpenStream, shows: boolean): void {
    const { deviceId: camera, grant } = open
    const reach = this.deps.valueReach ?? null
    // A hub without the values of cameras sends none, whatever the stamp says.
    const sends = shows && this.deps.values !== undefined
    const { given, refused } = judgeValues(grant.asked, camera, reach, sends)
    grant.give(given)
    this.say({ t: 'values', stream, given: [...given], refused: [...refused] })
    if (refused.length === 0) return
    this.log.info('media stream values refused', {
      tags: { deviceId: camera },
      meta: { stream, refused: refused.map(({ kind, reason }) => `${kind}:${reason}`) },
    })
  }

  /** A stream without pictures, once its sound was found. */
  private startSoundOnly(
    { stream, camera: deviceId, audio }: LiveOpenRequest,
    open: OpenStream,
    { opened, sound, release }: Extract<SoundOnlyOpening, { ok: true }>,
  ): void {
    this.say({ t: 'opened', stream, ...opened })
    // The carrier may break at any message, and then everything is closed by now.
    if (!this.streams.has(stream)) return release()
    // Sound alone has no picture to place a value on.
    this.answerAsked(stream, false)
    if (!this.streams.has(stream)) return release()
    const lane = this.scheduler.openLane()
    const say = (message: HubMessage): void => this.say(message)
    const { meter, clock, log: logger } = this
    const media = new SoundStream({
      ...{ stream, sound, lane, clock, say },
      run: new StreamLine(stream).nextRun(),
      line: new SoundLine({ stream, deviceId, lane, meter, logger, say }, audio),
      lost: (detail) =>
        this.streamFailed(stream, { reason: 'source-lost', fallback: false, detail }),
      fail: (detail) => this.streamFailed(stream, { reason: 'failed', fallback: false, detail }),
    })
    this.streams.set(stream, { ...open, media, cancelDeadline: () => {} })
    logger.info('media stream without pictures', { tags: { deviceId }, meta: { stream } })
    media.begin()
  }

  /** The live pictures of a stream: attached by `begin`, once the stream is known by them. */
  private livePart(
    request: LiveOpenRequest,
    opening: OpenedLive,
    { signal, ...place }: Pick<LivePlace, 'lane' | 'signal'> & Partial<LivePlace>,
  ): LivePart {
    const { stream } = request
    const { auto: steps, later } = opening
    let auto: AutoStream | null = null
    // What comes later is the picture to begin with: it is not taken for a step.
    const onCaughtUp = (): void => (later === undefined ? auto?.begin() : undefined)
    const live = this.liveStream(request, opening.sound, place, onCaughtUp)
    if (steps !== undefined) {
      auto = this.autoStream(request, live, steps, opening.opened)
    }
    const begin = (): void => {
      try {
        live.attach((handlers) => opening.attach(handlers))
      } catch (err) {
        this.streamFailed(stream, { reason: 'failed', fallback: true, detail: errMsg(err) })
      }
      if (later !== undefined) void this.followUp(request, live, auto, later, signal)
    }
    return { media: auto ?? live, begin }
  }

  /** Goes over to the picture that was asked for, when there is one after all. */
  private async followUp(
    { stream, camera }: LiveOpenRequest,
    live: LiveStream,
    auto: AutoStream | null,
    later: FullPictureLater,
    signal: AbortSignal,
  ): Promise<void> {
    const says = (served: ServedPicture): void => {
      const stands = auto === null ? {} : { auto: auto.state }
      this.say({ t: 'profile', stream, ...served, ...stands })
      auto?.begin(served)
    }
    const staysAsItIs = (detail: string): void => {
      if (signal.aborted) return
      this.log.warn('media stream: the full picture does not come', {
        tags: { deviceId: camera },
        meta: { stream, detail },
      })
      says(later.otherwise)
    }
    try {
      const full = await later.full(signal)
      if (signal.aborted) return full?.pictures.release()
      if (full === null) return staysAsItIs('there is none')
      live.changeTo((handlers) => full.pictures.attach(handlers), {
        changed: () => says(full.served),
        failed: staysAsItIs,
      })
    } catch (err) {
      staysAsItIs(errMsg(err))
    }
  }

  private autoStream(
    { stream, camera: deviceId }: LiveOpenRequest,
    live: LiveStream,
    steps: QualitySteps,
    { served, codecPath, reduced }: ServedPicture,
  ): AutoStream {
    return new AutoStream({
      stream,
      deviceId,
      live,
      steps,
      served: { served, codecPath, reduced },
      probe: this.probe,
      othersKbps: () => this.othersKbps(stream),
      clock: this.clock,
      logger: this.log,
      say: (message) => this.say(message),
    })
  }

  /** What the other streams of the connection need. */
  private othersKbps(stream: number): number {
    return [...this.streams]
      .filter(([id]) => id !== stream)
      .reduce((sum, [, { media }]) => sum + (media?.needsKbps() ?? 0), 0)
  }

  private liveStream(
    { stream, camera: deviceId, audio: withSound }: LiveOpenRequest,
    sound: LiveSound | undefined,
    place: Pick<LivePlace, 'lane'> & Partial<Omit<LivePlace, 'signal'>>,
    onCaughtUp: () => void,
  ): LiveStream {
    const grant = this.streams.get(stream)?.grant
    return new LiveStream({
      stream,
      deviceId,
      ...place,
      meter: this.meter,
      clock: this.clock,
      logger: this.log,
      say: (message) => this.say(message),
      end: (end) => this.streamFailed(stream, end),
      onCaughtUp,
      ...(sound === undefined ? {} : { sound, withSound }),
      ...(this.deps.values === undefined ? {} : { values: this.deps.values }),
      ...(grant === undefined ? {} : { grant }),
      onNotRewritten: (reason) => this.deps.notRewritten.note(deviceId, reason),
    })
  }

  private streamFailed(stream: number, end: StreamEnd): void {
    if (!this.streams.has(stream)) return
    const { reason, fallback, detail } = end
    this.endStream(stream, reason, detail)
    this.say({ t: 'ended', stream, reason, fallback })
  }

  private refuse(request: OpenRequest, refusal: OpenRefusal, detail: string): void {
    const { stream, camera } = request
    this.say({ t: 'refused', stream, command: 'open', ...refusal })
    this.log.info('media stream refused', {
      tags: { deviceId: camera },
      meta: { stream, reason: refusal.reason, fallback: refusal.fallback, detail },
    })
  }

  /** The one exit of a stream. */
  private endStream(stream: number, reason: string, detail: string | null): void {
    const open = this.forget(stream)
    if (open === undefined) return
    this.reassembler.forget(stream)
    this.talks.forget(stream, talkEndOf(reason))
    const did = open.media?.close() ?? { openMs: null }
    // The last lines of a connection are as few as its streams, and are always written.
    const log = this.ended ? this.deps.logger : this.log
    const meta = { stream, reason, detail, carrier: this.deps.carrier.kind, ...did }
    log.info('media stream ended', { tags: { deviceId: open.deviceId }, meta })
    const said = this.saidOf.forget(stream)
    this.deps.onStreamEnded?.({ ...meta, said, openMs: openMsOf(did), deviceId: open.deviceId })
  }

  /** What this connection serves: recordings, clips and talk only where this host has them. */
  private get features(): MediaFeature[] {
    const { recorded, clips, talk } = this.deps
    return MEDIA_FEATURES.filter((word) => {
      if (word === 'recorded') return recorded !== undefined
      if (word === 'clips') return clips !== undefined
      if (word === 'sound-only') return this.deps.live.openSoundOnly !== undefined
      // Named only where the values of cameras are at hand to be sent (D1354).
      if (word === 'values') return this.deps.values !== undefined
      return word === 'talk' ? talk !== undefined : true
    })
  }

  private say(said: HubMessage): void {
    if (this.ended) return
    this.saidOf.heard(said)
    const message = said.t === 'opened' ? { ...said, talk: this.talks.offers(said.stream) } : said
    this.scheduler.text(encodeMediaText(message))
    if (this.scheduler.waitingControl > CONTROL_WAITING_MAX) {
      this.close('peer-stalled', 'too many answers wait')
    }
    this.watchPeer()
  }

  private toCarrier(message: string | Uint8Array): boolean {
    if (this.ended) return false
    try {
      this.deps.carrier.send(message)
    } catch (err) {
      this.finish('carrier-lost', errMsg(err))
      this.freeCarrier(null)
      return false
    }
    this.watchPeer()
    return !this.ended
  }

  private get peerOwes(): boolean {
    return this.meter.unconfirmedBytes > 0 || !this.scheduler.idle
  }

  /** While something waits for the peer, look again when it could have been silent for too long. */
  private watchPeer(): void {
    if (this.ended || this.cancelStallCheck !== null || !this.peerOwes) return
    this.takenAt = this.clock.now()
    this.checkPeerIn(PEER_STALLED_MS)
  }

  private checkPeerIn(ms: number): void {
    this.cancelStallCheck = this.clock.after(ms, () => {
      this.cancelStallCheck = null
      if (!this.peerOwes) return
      const left = this.takenAt + PEER_STALLED_MS - this.clock.now()
      if (left > 0) this.checkPeerIn(left)
      else this.close('peer-stalled', 'nothing was taken')
    })
  }

  /** The one exit of the connection. */
  private finish(end: SessionEnd, detail?: string): void {
    if (this.ended) return
    this.ended = true
    const { carrier, logger } = this.deps
    const streams = this.streams.size
    const { unconfirmedBytes, waitingBytes } = this.meter
    const talksEnded = this.talks.close(end)
    for (const stream of this.streams.keys()) this.endStream(stream, end, detail ?? null)
    this.deps.recorded?.close()
    this.deps.clips?.close()
    this.cancelStallCheck?.()
    this.cancelHelloCheck()
    logger.info('media session ended', {
      meta: {
        reason: end,
        detail: detail ?? null,
        carrier: carrier.kind,
        streams,
        unconfirmedBytes,
        waitingBytes: Math.round(waitingBytes),
        linesLeftOut: this.log.leftOut,
        openMs: Math.round(this.clock.now() - this.startedAt),
        line: carrier.facts?.() ?? null,
      },
    })
    this.deps.onEnded?.(end, detail ?? null)
    if (end === 'carrier-lost') return
    try {
      // Past the queue: whatever waits there is for streams that are over.
      for (const said of [...talksEnded, { t: 'bye', reason: end } as const]) {
        carrier.send(encodeMediaText(said))
      }
    } catch (err) {
      logger.debug('media session: the goodbye was not sent', { meta: { error: errMsg(err) } })
    }
    this.freeCarrier(end)
  }

  private freeCarrier(reason: MediaByeReason | null): void {
    try {
      this.deps.carrier.close(reason)
    } catch (err) {
      const meta = { error: errMsg(err) }
      this.deps.logger.debug('media session: the carrier was closed already', { meta })
    }
  }
}
