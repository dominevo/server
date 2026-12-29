import {
  type CamProfile,
  errMsg,
  type HubMessage,
  type MediaAccept,
  type MediaQuality,
  type MediaReachKind,
} from '@dominevo/types'
import { heard } from './device-answers.js'
import { OPENING_MAX_MS, OPENING_WAIT_MAX_MS, RECORDED_OPENING_MAX_MS } from './limits.js'
import type { SessionLog } from './line-budget.js'
import type { LinkMeter } from './link-meter.js'
import type {
  LiveOpening,
  LiveOpenRequest,
  OpeningWait,
  OpenRefusal,
  OpenRequest,
  ServedPicture,
} from './live-source.js'
import type { LivePicture } from './live-stream.js'
import type { AckMessage, MediaStream, StreamCommand } from './media-stream.js'
import { RecordedPictures } from './recorded-pictures.js'
import type {
  RecordedAsk,
  RecordedEvents,
  RecordedPlayer,
  RecordedUnit,
  RecordedViewer,
} from './recorded-source.js'
import type { StreamLane } from './scheduler.js'
import type { SessionClock } from './session-clock.js'
import type { StreamLine } from './stream-line.js'

export type OpenedLive = Extract<LiveOpening, { ok: true }>

/** Where the live pictures of a stream go that may leave them again. */
export interface LivePlace {
  readonly lane: StreamLane<LivePicture>
  readonly line: StreamLine
  /** Ends what follows the attach. */
  readonly signal: AbortSignal
}

/** Live pictures that were opened: `begin` attaches them. */
export interface LivePart {
  readonly media: MediaStream
  begin(): void
}

export interface TimelineStreamContext extends Pick<LivePlace, 'lane' | 'line'> {
  readonly request: OpenRequest
  readonly meter: LinkMeter
  readonly clock: SessionClock
  readonly logger: SessionLog
  readonly recorded: RecordedViewer
  readonly say: (message: HubMessage) => void
  readonly onNotRewritten: (reason: string) => void
  /** The opener of live pictures: a wait is told, and `signal` ends it. */
  readonly openLive: (
    request: LiveOpenRequest,
    onWait: (wait: OpeningWait) => void,
    signal: AbortSignal,
  ) => Promise<LiveOpening>
  readonly startLive: (request: LiveOpenRequest, opening: OpenedLive, place: LivePlace) => LivePart
  /** A stream that was to start in a recording does not open. `null`: its line is written. */
  readonly refuseOpen: (refusal: OpenRefusal, detail: string | null) => void
}

interface ShownLive {
  readonly media: MediaStream
  readonly abort: AbortController
}

/** One way back to live that is looked for. */
interface GoingLive {
  readonly abort: AbortController
  cancelDeadline: () => void
}

type SaidState = Extract<HubMessage, { t: 'state' }>['state']

const NO_ANSWER = { reason: 'source-unavailable', fallback: false } as const

/**
 * One stream that shows live pictures or a recording, and goes from one to the other on the same id
 * (planning#1368). Live pictures are those of every live stream; the recording is the timeline that
 * the WebRTC view uses too, behind {@link RecordedPlayer}. Here is only which of the two is shown:
 * live goes on until the first recorded picture is there, a recording until live is.
 */
export class TimelineStream implements MediaStream {
  private readonly pictures: RecordedPictures
  private live: ShownLive | null = null
  private player: RecordedPlayer | null = null
  /** The page asked for the recording last, and it is not refused. */
  private wantsRecorded = false
  private goingLive: GoingLive | null = null
  /** Openers at work, those nobody waits for included. */
  private openers = 0
  private readonly idle: (() => void)[] = []
  private profile: MediaQuality
  private accept: MediaAccept
  /** What the page was told of the picture, the recorded one included. */
  private served: ServedPicture | null = null
  private servedSaid = ''
  private saidState: SaidState | null = null
  /** `false`: the page still waits for the answer to its `open`. */
  private isOpened: boolean
  private cancelOpening = (): void => {}
  /** What `opened` says of the camera. */
  private qualities: readonly CamProfile[] = []
  private readonly openedAt: number
  private closed = false

  constructor(private readonly context: TimelineStreamContext) {
    const { stream, camera: deviceId, profile } = context.request
    const { lane, line, meter, logger, say, onNotRewritten } = context
    this.profile = profile
    this.accept = context.request.accept
    this.openedAt = context.clock.now()
    this.isOpened = context.request.start.kind === 'live'
    this.pictures = new RecordedPictures({
      ...{ stream, deviceId, lane, line, meter, logger, say, onNotRewritten },
      settled: (seq) => this.player?.settled(seq),
    })
  }

  get showing(): MediaReachKind {
    return this.live === null ? 'recordings' : 'live'
  }

  /** Shows live pictures from here on: those the stream starts with, or those it comes back to. */
  startLive(request: LiveOpenRequest, opening: OpenedLive): LivePart {
    const { lane, line } = this.context
    const abort = new AbortController()
    const place = { lane: withoutClosing(lane), line, signal: abort.signal }
    const part = this.context.startLive(request, opening, place)
    this.live = { media: part.media, abort }
    this.saidState = null
    return { media: this, begin: () => part.begin() }
  }

  /** For a stream that starts in a recording: nothing of the camera itself is touched. */
  startRecorded(atMs: number, qualities: readonly CamProfile[]): void {
    this.qualities = qualities
    // The session said so while the qualities were looked up.
    this.saidState = 'loading'
    this.cancelOpening = this.context.clock.after(RECORDED_OPENING_MAX_MS, () =>
      this.context.refuseOpen(NO_ANSWER, 'the recordings did not answer'),
    )
    // The page moved on already, while the camera was looked up.
    if (this.wantsRecorded || this.goingLive !== null) return
    this.wantsRecorded = true
    this.recordings().open(atMs)
  }

  ack(message: AckMessage): void {
    this.pictures.ack(message)
    this.live?.media.ack(message)
  }

  arrived(): void {
    this.pictures.arrived()
    this.live?.media.arrived?.()
  }

  command(message: StreamCommand): boolean {
    switch (message.t) {
      case 'goLive':
        this.goLive()
        return true
      case 'warm':
        this.recordings().warm(message.atMs)
        return true
      case 'accept':
        this.accept = heard(this.accept, message)
        this.recordings().answered(message)
        this.live?.media.command(message)
        return true
      case 'setProfile':
        if (!this.wantsRecorded) return this.live?.media.command(message) ?? false
        this.profile = message.profile
        this.recordings().setProfile(message.profile)
        return true
      case 'seek':
      case 'scrubStart':
        this.stopGoingLive()
        this.wantsRecorded = true
        return this.recordings().command(message)
      case 'scrubTo':
      case 'scrubCommit':
        // It ends a drag: without one there is nothing to end, and the player says so.
        if (message.t === 'scrubCommit') this.stopGoingLive()
        if (message.t === 'scrubCommit') this.wantsRecorded = true
        return this.recordings().command(message)
      case 'setRate':
      case 'pause':
      case 'resume':
      case 'step':
        return this.wantsRecorded && this.recordings().command(message)
      default:
        return this.live?.media.command(message) ?? false
    }
  }

  needsKbps(): number {
    return this.live?.media.needsKbps() ?? this.pictures.needsKbps()
  }

  /** Resolves when no opener of this stream is at work any more; `null` when there is none. */
  unfinished(): Promise<void> | null {
    return this.openers === 0 ? null : new Promise((resolve) => this.idle.push(resolve))
  }

  close(): Readonly<Record<string, unknown>> {
    this.closed = true
    this.cancelOpening()
    this.stopGoingLive()
    const live = this.leaveLive()
    const recorded =
      this.player === null ? {} : { ...this.pictures.close(), ...this.player.close() }
    this.context.lane.close()
    const openMs = Math.round(this.context.clock.now() - this.openedAt)
    return { ...live, ...recorded, openMs }
  }

  private recordings(): RecordedPlayer {
    this.player ??= this.context.recorded.play({
      stream: this.context.request.stream,
      deviceId: this.context.request.camera,
      profile: this.profile,
      accept: this.accept,
      logger: this.context.logger,
      events: this.events,
    })
    return this.player
  }

  private readonly events: RecordedEvents = {
    unit: (unit) => this.unit(unit),
    pushed: (seq) => this.pictures.pushed(seq),
    ready: () => this.pictures.ready(),
    state: (state) => {
      if (this.wantsRecorded) this.tellState(state)
    },
    served: (picture) => this.tellServed(picture),
    gap: (atMs, nextAtMs) => {
      if (this.closed || !this.wantsRecorded) return
      this.leaveLive()
      this.sayOpened()
      this.say({ t: 'gap', stream: this.stream, atMs, nextAtMs })
    },
    ended: () => {
      if (this.closed || !this.wantsRecorded) return
      this.say({ t: 'ended', stream: this.stream, reason: 'recording-end', fallback: false })
    },
    refused: (command, refusal) => this.refused(command, refusal),
  }

  private get stream(): number {
    return this.context.request.stream
  }

  private say(message: HubMessage): void {
    if (!this.closed) this.context.say(message)
  }

  private unit(unit: RecordedUnit): void {
    if (this.closed || !this.wantsRecorded) return
    this.leaveLive()
    this.sayOpened()
    this.pictures.take(unit)
  }

  private leaveLive(): Readonly<Record<string, unknown>> {
    const { live } = this
    if (live === null) return {}
    this.live = null
    live.abort.abort()
    return live.media.close()
  }

  private tellState(state: SaidState): void {
    if (state === this.saidState) return
    this.saidState = state
    this.say({ t: 'state', stream: this.stream, state })
  }

  private tellServed(picture: ServedPicture): void {
    this.served = picture
    if (this.live === null) this.sayServed()
  }

  /** Once per picture that is served; a live one says it by itself. */
  private sayServed(): void {
    const said = JSON.stringify(this.served)
    if (!this.isOpened || this.served === null || said === this.servedSaid) return
    this.servedSaid = said
    this.say({ t: 'profile', stream: this.stream, ...this.served })
  }

  /** The first picture of a recording is there, or it is known that there is none at that moment. */
  private sayOpened(): void {
    if (this.isOpened) return this.sayServed()
    this.isOpened = true
    this.cancelOpening()
    const picture = this.served ?? { served: null, codecPath: 'as-is', reduced: null }
    this.servedSaid = JSON.stringify(picture)
    const facts = { audio: false, talk: false, recorded: true }
    this.say({
      t: 'opened',
      stream: this.stream,
      profiles: [...this.qualities],
      ...picture,
      ...facts,
    })
  }

  private refused(command: RecordedAsk, refusal: OpenRefusal): void {
    if (this.closed) return
    if (!this.isOpened) return this.context.refuseOpen(refusal, null)
    this.say({ t: 'refused', stream: this.stream, command, ...refusal })
    if (command === 'setProfile') return
    if (this.live === null) return this.tellState('paused')
    // The live picture never stopped.
    this.wantsRecorded = false
    this.tellState('live')
  }

  private goLive(): void {
    if (this.live !== null) {
      if (!this.wantsRecorded) return
      this.wantsRecorded = false
      this.player?.stop()
      return this.tellState('live')
    }
    if (this.goingLive !== null) return
    // One that is given up may still be at work, and one more is all this stream gets.
    if (this.openers >= 2) return this.liveRefused({ reason: 'busy', fallback: false })
    this.wantsRecorded = false
    this.player?.stop()
    this.pictures.drop()
    this.tellState('loading')
    void this.findLive()
  }

  private async findLive(): Promise<void> {
    const { request, clock, logger } = this.context
    const abort = new AbortController()
    const going: GoingLive = { abort, cancelDeadline: () => {} }
    this.goingLive = going
    const waitFor = (ms: number): void => {
      going.cancelDeadline()
      going.cancelDeadline = clock.after(ms, () => {
        this.stopGoingLive()
        this.liveRefused(NO_ANSWER)
      })
    }
    waitFor(OPENING_MAX_MS)
    const told = new Set<OpeningWait>()
    const onWait = (wait: OpeningWait): void => {
      if (this.goingLive !== going || told.has(wait)) return
      told.add(wait)
      waitFor(OPENING_WAIT_MAX_MS)
      this.tellState(wait)
    }
    const start = { kind: 'live', intent: 'play' } as const
    const live: LiveOpenRequest = { ...request, profile: this.profile, accept: this.accept, start }
    let opening: LiveOpening = { ok: false, refusal: NO_ANSWER }
    this.openers += 1
    try {
      opening = await this.context.openLive(live, onWait, abort.signal)
    } catch (err) {
      logger.warn('media stream: the camera could not be opened', {
        tags: { deviceId: request.camera },
        meta: { stream: request.stream, error: errMsg(err) },
      })
    }
    this.openerDone()
    if (this.goingLive !== going) return opening.ok ? opening.release() : undefined
    this.goingLive = null
    going.cancelDeadline()
    if (!opening.ok) return this.liveRefused(opening.refusal)
    this.showLive(live, opening)
  }

  private showLive(request: LiveOpenRequest, opening: OpenedLive): void {
    const { served, codecPath, reduced } = opening.opened
    const { auto: steps } = opening
    const auto = steps === undefined ? {} : { auto: { step: steps.start, why: 'start' } as const }
    if (this.isOpened) {
      this.say({ t: 'profile', stream: this.stream, served, codecPath, reduced, ...auto })
    } else {
      this.isOpened = true
      this.cancelOpening()
      this.say({ t: 'opened', stream: this.stream, ...opening.opened, recorded: true, ...auto })
    }
    // A recorded picture that follows has to say what it is again.
    this.servedSaid = ''
    if (this.closed) return opening.release()
    this.startLive(request, opening).begin()
  }

  private liveRefused(refusal: OpenRefusal): void {
    if (!this.isOpened) return this.context.refuseOpen(refusal, 'refused by the opener')
    const { request, logger } = this.context
    logger.info('media stream refused', {
      tags: { deviceId: request.camera },
      meta: { stream: request.stream, command: 'goLive', ...refusal },
    })
    this.say({ t: 'refused', stream: this.stream, command: 'goLive', ...refusal })
    // The timeline is where it was: `resume` and `step` go on from there.
    this.wantsRecorded = true
    this.tellState('paused')
  }

  private stopGoingLive(): void {
    this.goingLive?.cancelDeadline()
    this.goingLive?.abort.abort()
    this.goingLive = null
  }

  private openerDone(): void {
    this.openers -= 1
    if (this.openers === 0) for (const told of this.idle.splice(0)) told()
  }
}

/** The lane of a stream that outlives its live pictures: what they close is what they queued. */
const withoutClosing = (lane: StreamLane<LivePicture>): StreamLane<LivePicture> => ({
  get waitingPictures() {
    return lane.waitingPictures
  },
  get waitingBytes() {
    return lane.waitingBytes
  },
  pictures: (items) => lane.pictures(items),
  sound: (item) => lane.sound(item),
  still: (item) => lane.still(item),
  dropPictures: (keep) => lane.dropPictures(keep),
  dropRest: () => lane.dropRest(),
  close: () => {
    lane.dropPictures(() => false)
    lane.dropRest()
  },
})
