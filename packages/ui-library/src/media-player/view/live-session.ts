/**
 * One live view: which stream it shows, and how it gets its picture back when that stream, the
 * connection or the decoder lets it down. It hands over to the other transport for what is missing
 * here, never for a failure. It draws nothing and knows no framework.
 */
import type { CamProfile } from '@dominevo/types'
import type { MediaQuality } from '@dominevo/types/media-protocol'
import {
  type Acquired,
  type ConnectionEnd,
  type HubLink,
  type MediaConnection,
  RetryPace,
} from '../connection'
import {
  DecoderAnswers,
  findMediaSource,
  LiveSink,
  type MediaSourceChoice,
  type StandingPicture,
} from '../sink'
import { type ClimbReport, climbTarget, START_PROFILE } from './climb'
import {
  type Failure,
  failureOf,
  FROZEN_MS,
  type HandOverReason,
  isQuietEnd,
  isStaleAnswer,
  type MissingFunction,
  verdictOf,
} from './reasons'
import { type Trouble, TroubleLog, type TryingAgain } from './trouble-log'
import {
  type AttachCost,
  type OpenedPicture,
  type StreamFailure,
  ViewStream,
  type WaitingFor,
} from './view-stream'

export type LiveViewState =
  | { readonly state: 'connecting'; readonly waitingFor: WaitingFor | null }
  | { readonly state: 'playing' }
  /** No picture, and the view goes on trying by itself. Said again after each attempt. */
  | TryingAgain
  /** Nothing is tried any more until a person asks. */
  | {
      readonly state: 'error'
      readonly reason: string
      /** Another attempt would end the same: no right, no such camera, no decoder. */
      readonly isFinal: boolean
    }

/** The moments of one opening, in ms from the start of the view, and what they were of. */
export interface OpeningReport {
  readonly connectedMs: number | null
  readonly warmConnection: boolean | null
  readonly carrier: string | null
  readonly openedMs: number | null
  readonly firstPictureMs: number | null
  /** Drawn on the screen. `null`: it never was. */
  readonly drawnMs: number | null
  readonly codec: string | null
  readonly codecPath: string | null
  readonly reduced: string | null
  readonly served: string | null
  readonly attach: AttachCost['source'] | null
  /** The camera had to be woken, or converted, first. */
  readonly waitedFor: WaitingFor | null
  readonly mediaSource: MediaSourceChoice['api'] | null
}

export interface LiveSessionEvents {
  state(state: LiveViewState): void
  /** What the hub sends now. */
  served(picture: OpenedPicture): void
  /** Once, at the first picture on the screen. */
  drawn(report: OpeningReport): void
  climbed(report: ClimbReport): void
  /** One failure, and when the next attempt is made. */
  trouble(trouble: Trouble): void
  /** The video element is about to lose its picture: the owner draws it until the next one. */
  blanked(): void
  /** Once, and the last thing it says. The last picture stays until `close`. */
  handOver(reason: HandOverReason, detail: string | null, report: OpeningReport): void
}

export interface LiveSessionInput {
  readonly link: HubLink
  readonly video: HTMLVideoElement
  readonly camera: number
  readonly quality: MediaQuality
  /** `null`: this browser has no media source. */
  readonly mediaSource?: MediaSourceChoice | null
  /** Shared by the views of a page: the device answers the same for each. */
  readonly answers?: DecoderAnswers
  /** The link to the hub, for the climb of "Automatic". */
  readonly measureLink: () => Promise<number | undefined>
  readonly surfacePx: () => number | null
  readonly events: LiveSessionEvents
  readonly now?: () => number
  /** Of the pauses between attempts, 0 to 1. */
  readonly random?: () => number
}

/** Why a second stream is opened beside the one that is shown. */
type ChangeCause = 'climb' | 'step-back' | 'quality' | 'new-address'

const NOTHING_YET: OpeningReport = {
  connectedMs: null,
  warmConnection: null,
  carrier: null,
  openedMs: null,
  firstPictureMs: null,
  drawnMs: null,
  codec: null,
  codecPath: null,
  reduced: null,
  served: null,
  attach: null,
  waitedFor: null,
  mediaSource: null,
}
/** A tap on a connection that may be dead: no sign of life by then, and another one is made. */
export const SIGN_OF_LIFE_MS = 300
/** The most a dead connection may cost a tap, however far away the hub is. */
export const SIGN_OF_LIFE_MAX_MS = 1_500
/** Twice the way there and back. A way that was not measured yet may be a long one. */
export const signOfLifeWithin = (roundTripMs: number | null): number =>
  roundTripMs === null
    ? SIGN_OF_LIFE_MAX_MS
    : Math.min(SIGN_OF_LIFE_MAX_MS, Math.max(SIGN_OF_LIFE_MS, 2 * roundTripMs))

const startOf = (quality: MediaQuality): CamProfile =>
  quality === 'auto' ? START_PROFILE : quality

export class LiveSession {
  private readonly now: () => number
  private readonly startedAt: number
  private readonly trouble: TroubleLog
  /** Of a quality the hub refuses. That the old picture plays meanwhile says nothing of it. */
  private readonly qualityPace: RetryPace
  private readonly answers: DecoderAnswers
  private readonly choice: MediaSourceChoice | null
  private readonly stopMoving: () => void
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()
  private sink: LiveSink | null = null
  private quality: MediaQuality
  /** Asked of the hub for the stream that is shown, or being opened to be. */
  private profile: CamProfile
  private main: ViewStream | null = null
  private next: { readonly stream: ViewStream; readonly cause: ChangeCause } | null = null
  private report = NOTHING_YET
  /** `none`: not tried. `over`: held, failed or stepped back, and not tried again. */
  private climb: 'none' | 'trying' | 'up' | 'over' = 'none'
  private climbAskedAt = 0
  private climbMbps: number | null = null
  private attempt = 0
  /** Ends the wait for the connection of an attempt that is over. */
  private attaching: AbortController | null = null
  /** Until the next attempt. */
  private againTimer: ReturnType<typeof setTimeout> | null = null
  private wasDrawn = false
  /** A person asked, and no picture was drawn since: a camera that sleeps is woken for them. */
  private isAwaited = true
  /** The stream is opened again because its picture froze. */
  private isThawing = false
  private askedAgain = false
  private isHidden = false
  private attachWhenVisible = false
  private isOver = false

  constructor(private readonly input: LiveSessionInput) {
    this.now = input.now ?? ((): number => performance.now())
    this.startedAt = this.now()
    this.quality = input.quality
    this.profile = startOf(input.quality)
    const { mediaSource } = input
    this.choice = mediaSource === undefined ? findMediaSource() : mediaSource
    this.answers =
      input.answers ?? new DecoderAnswers((mime) => this.choice?.canPlay(mime) === true)
    this.trouble = new TroubleLog(this.now, (state) => this.tell(state), input.random)
    this.qualityPace = new RetryPace(input.random)
    this.stopMoving = input.link.onMoved(() => this.change(this.profile, 'new-address'))
  }

  start(): void {
    this.input.events.state({ state: 'connecting', waitingFor: null })
    if (this.choice === null) return this.leave('no-media-source')
    this.report = { ...this.report, mediaSource: this.choice.api }
    this.sink = this.sinkOf(this.choice)
    this.trouble.begins()
    void this.attach('play', true)
  }

  private sinkOf(choice: MediaSourceChoice): LiveSink {
    return new LiveSink(
      this.input.video,
      choice,
      {
        shown: (feed) => this.onShown(feed),
        stalled: (feed, standing) => this.onStanding(feed, standing),
        failed: (detail, codec) => this.onBroken(choice, detail, codec),
      },
      this.now,
    )
  }

  /** When the camera took the picture that is on the screen, epoch ms. */
  get shownCapturedAtMs(): number | null {
    return this.sink?.shownCapturedAtMs ?? null
  }

  /** Of the picture that is on the screen, as the codec string of the camera. */
  get shownCodec(): string | null {
    return this.main?.isShown === true ? this.main.codec : null
  }

  /** What is known of the opening so far; whole from `drawn` on. */
  get opening(): OpeningReport {
    return this.wasDrawn || this.main === null ? this.report : this.openingOn(this.main)
  }

  /** A person chose another quality. */
  setQuality(quality: MediaQuality): void {
    if (this.isOver || quality === this.quality) return
    this.quality = quality
    this.climb = 'none'
    this.qualityPace.reset()
    // It was for the quality before.
    if (this.main !== null) this.stopAsking()
    if (this.main?.isShown !== true) {
      this.profile = startOf(quality)
      if (this.main !== null) void this.attach(this.intent)
      return
    }
    if (quality !== 'auto') return this.change(quality, 'quality')
    // What is shown stays until the link was measured.
    void this.tryToClimb(this.main)
  }

  /** A person asked for the picture again. */
  reconnect(): void {
    if (this.isOver) return
    this.isAwaited = true
    this.askedAgain = false
    this.sink?.excuseStall()
    this.trouble.begins()
    this.trouble.startOver()
    this.input.link.tryNow()
    this.input.events.state({ state: 'connecting', waitingFor: null })
    void this.attach('play')
  }

  /** The network is back: what waits for its next attempt does not wait any longer. */
  tryNow(): void {
    if (this.isOver) return
    this.trouble.startOver()
    this.input.link.tryNow()
    if (this.againTimer !== null && this.main === null) void this.attach(this.intent)
  }

  hidden(): void {
    this.isHidden = true
    this.trouble.excused()
  }

  visible(): void {
    const wasHidden = this.isHidden
    this.isHidden = false
    if (this.isOver) return
    this.sink?.resume()
    if (this.attachWhenVisible) {
      this.attachWhenVisible = false
      this.trouble.startOver()
      this.input.link.tryNow()
      void this.attach(this.intent)
    } else if (wasHidden) this.tryNow()
  }

  /** The owner needs what only the other transport has. */
  handOver(missing: MissingFunction, detail: string | null = null): void {
    this.leave(missing, detail)
  }

  close(): void {
    this.stop()
    this.sink?.close()
  }

  private stop(): void {
    this.isOver = true
    this.attempt += 1
    this.stopMoving()
    this.stopAsking()
    this.attaching?.abort()
    this.trouble.close()
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    this.closeStreams()
  }

  private closeStreams(): void {
    this.next?.stream.close()
    this.next = null
    this.closeMain()
  }

  private closeMain(): void {
    const { main } = this
    this.main = null
    main?.close()
  }

  private leave(reason: HandOverReason, detail: string | null = null): void {
    if (this.isOver) return
    this.stop()
    this.input.events.handOver(reason, detail, this.report)
  }

  private tell(state: TryingAgain): void {
    if (!this.isHidden && !this.isOver) this.input.events.state(state)
  }

  /**
   * The view has no picture and gets it back here, with the last one on the screen meanwhile.
   * @param of whose pause comes before the next attempt: the views of a page share the link's.
   */
  private failed(failure: Failure, of: 'view' | 'link' = 'view'): void {
    if (this.isOver) return
    this.stopAsking()
    this.closeStreams()
    if (this.climb === 'trying') this.climb = 'none'
    // A page in the background is slow and sees nothing: it tries again when it is back.
    if (this.isHidden) {
      this.attachWhenVisible = true
      return
    }
    const againInMs = of === 'link' ? this.input.link.pauseMs : this.trouble.pauseAfter(failure)
    this.input.events.trouble(this.trouble.failed(failure, againInMs))
    this.input.events.state(this.trouble.message ?? { state: 'connecting', waitingFor: null })
    if (of === 'link') return void this.attach(this.intent)
    this.askAgainIn(againInMs, () => {
      if (this.isHidden) this.attachWhenVisible = true
      else void this.attach(this.intent)
    })
  }

  /** Over until a person asks. */
  private ends(reason: string, isFinal: boolean): void {
    this.trouble.excused()
    this.input.events.state({ state: 'error', reason, isFinal })
  }

  private since(at: number = this.now()): number {
    return Math.round(at - this.startedAt)
  }

  private after(ms: number, run: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      run()
    }, ms)
    this.timers.add(timer)
  }

  private askAgainIn(ms: number, run: () => void): void {
    this.stopAsking()
    this.againTimer = setTimeout(() => {
      this.againTimer = null
      run()
    }, ms)
  }

  private stopAsking(): void {
    if (this.againTimer !== null) clearTimeout(this.againTimer)
    this.againTimer = null
  }

  /** Of a stream that is opened again without anybody asking. */
  private get intent(): 'play' | 'glance' {
    return this.isAwaited ? 'play' : 'glance'
  }

  /** The stream of the view, new. The last picture stays until its first one is here. */
  private async attach(intent: 'play' | 'glance', atOnce = false): Promise<void> {
    this.attempt += 1
    const { attempt } = this
    this.stopAsking()
    this.closeStreams()
    this.attaching?.abort()
    this.attaching = new AbortController()
    const { signal } = this.attaching
    const taken = await this.input.link.acquire({ signal, atOnce })
    if (attempt !== this.attempt || this.isOver) return
    if (!taken.ok) return this.notConnected(taken)
    const { connection, warm } = taken
    if (this.report.connectedMs === null) {
      this.report = {
        ...this.report,
        connectedMs: this.since(),
        warmConnection: warm,
        carrier: connection.carrierKind,
      }
    }
    if (warm) this.wantsSignOfLife(connection)
    const stream = this.streamOf(connection, this.profile, intent)
    this.main = stream
    stream?.open()
  }

  private notConnected(taken: Extract<Acquired, { ok: false }>): void {
    if (taken.kind === 'cannot') return this.leave(taken.limit)
    if (taken.kind === 'forbidden') return this.ends('scope', true)
    this.failed({ reason: taken.failure, detail: taken.detail, leastMs: 0 }, 'link')
  }

  private wantsSignOfLife(connection: MediaConnection): void {
    const askedAt = this.now()
    connection.ping()
    this.after(signOfLifeWithin(connection.roundTripMs), () => {
      if (connection.isOpen && connection.heardAt < askedAt) this.input.link.giveUp(connection)
    })
  }

  private streamOf(
    connection: MediaConnection,
    profile: CamProfile,
    intent: 'play' | 'glance',
  ): ViewStream | null {
    const { sink, answers, now, input } = this
    if (sink === null) return null
    const stream: ViewStream = new ViewStream({
      connection,
      sink,
      answers,
      camera: input.camera,
      profile,
      intent,
      now,
      events: {
        waiting: (waitedFor) => this.onWaiting(stream, waitedFor),
        served: (picture) => this.onServed(stream, picture),
        shown: () => undefined,
        attached: ({ source }) => {
          if (stream !== this.main || this.report.attach !== null) return
          this.report = { ...this.report, attach: source }
        },
        failed: (failure) => this.onFailed(stream, failure),
      },
    })
    return stream
  }

  private onWaiting(stream: ViewStream, waitedFor: WaitingFor): void {
    if (stream !== this.main || stream.isShown) return
    // A camera that sleeps is no failure, however long it takes.
    if (waitedFor === 'waking') this.trouble.excused()
    if (!this.wasDrawn) {
      this.report = { ...this.report, waitedFor: this.report.waitedFor ?? waitedFor }
    }
    this.input.events.state({ state: 'connecting', waitingFor: waitedFor })
  }

  private onServed(stream: ViewStream, picture: OpenedPicture): void {
    if (stream === this.main) return this.input.events.served(picture)
    const shown = this.main?.picture
    const { next } = this
    // The hub has nothing better: do not carry the same pictures twice.
    if (next?.cause !== 'climb' || picture.reduced !== null) return
    if (picture.served !== shown?.served || picture.codecPath !== shown?.codecPath) return
    this.climbOver('held', 'nothing-better')
  }

  private onShown(feed: number): void {
    const { main, next } = this
    if (next?.stream.feed.id === feed) return this.changed(next.stream, next.cause)
    if (main?.feed.id !== feed) return
    main.nowShown()
    this.isShowing()
    this.input.events.state({ state: 'playing' })
    if (!this.wasDrawn) this.firstDrawn(main)
    this.climbFrom(main)
  }

  private isShowing(): void {
    this.trouble.shown()
    this.isAwaited = false
    this.isThawing = false
  }

  private climbFrom(shown: ViewStream): void {
    if (this.quality === 'auto' && this.climb === 'none') void this.tryToClimb(shown)
  }

  private firstDrawn(stream: ViewStream): void {
    this.report = { ...this.openingOn(stream), drawnMs: this.since() }
    this.wasDrawn = true
    this.input.events.drawn(this.report)
  }

  private openingOn({ openedAt, firstPictureAt, codec, picture }: ViewStream): OpeningReport {
    return {
      ...this.report,
      openedMs: openedAt === null ? null : this.since(openedAt),
      firstPictureMs: firstPictureAt === null ? null : this.since(firstPictureAt),
      codec,
      codecPath: picture?.codecPath ?? null,
      reduced: picture?.reduced ?? null,
      served: picture?.served ?? null,
    }
  }

  /** The other stream is on the screen: the one before it goes at once. */
  private changed(stream: ViewStream, cause: ChangeCause): void {
    this.next = null
    this.closeMain()
    this.main = stream
    this.profile = stream.profile
    stream.nowShown()
    this.isShowing()
    if (stream.picture !== null) this.input.events.served(stream.picture)
    if (cause !== 'climb') return this.climbFrom(stream)
    this.climbOver(stream.profile === START_PROFILE ? 'down' : 'up', null, stream)
  }

  private change(profile: CamProfile, cause: ChangeCause): void {
    if (this.isOver) return
    // Another address in the middle of a climb: it is tried from there.
    if (cause === 'new-address' && this.next?.cause === 'climb') this.climb = 'none'
    this.next?.stream.close()
    this.next = null
    if (cause === 'new-address') return void this.moveOver(profile)
    if (cause !== 'climb') this.profile = profile
    const connection = this.main?.connection
    if (connection === undefined) return
    if (!connection.hasRoom) {
      if (cause === 'climb') {
        if (profile !== START_PROFILE) return this.climbOver('held', 'stream-limit')
        this.climbOver('down', 'stream-limit')
        this.profile = profile
      }
      // One stream at a time: the last picture stays meanwhile.
      return void this.attach('glance')
    }
    this.openBeside(connection, profile, cause)
  }

  private async moveOver(profile: CamProfile): Promise<void> {
    const { attempt } = this
    const taken = await this.input.link.acquire()
    if (attempt !== this.attempt || this.isOver || !taken.ok || this.main === null) return
    if (taken.connection === this.main.connection) return
    if (this.main.isShown) return this.openBeside(taken.connection, profile, 'new-address')
    void this.attach(this.intent)
  }

  private openBeside(connection: MediaConnection, profile: CamProfile, cause: ChangeCause): void {
    const stream = this.streamOf(connection, profile, 'glance')
    if (stream === null) return
    this.next = { stream, cause }
    stream.open()
  }

  private async tryToClimb(from: ViewStream): Promise<void> {
    this.climb = 'trying'
    const mbps = await this.input.measureLink().catch(() => undefined)
    if (this.isOver || this.climb !== 'trying') return
    const { main } = this
    if (main !== from || from.picture === null) {
      this.climb = 'none'
      // Another stream of the view was shown meanwhile, and did not ask while this one did.
      if (main !== from && main?.isShown === true) this.climbFrom(main)
      return
    }
    const surfacePx = this.input.surfacePx()
    const target = climbTarget({ picture: from.picture, surfacePx, mbps })
    this.climbMbps = target.mbps
    this.climbAskedAt = this.now()
    if (target.to === null) return this.climbOver('held', target.hold)
    // The hub was asked for that already, and has a reason to serve another one.
    if (target.to === from.profile) return this.climbOver('held', 'nothing-better')
    this.change(target.to, 'climb')
  }

  private climbOver(
    outcome: ClimbReport['outcome'],
    detail: string | null,
    stream: ViewStream | null = this.next?.stream ?? null,
  ): void {
    this.climb = outcome === 'up' ? 'up' : 'over'
    this.input.events.climbed({
      atMs: this.since(outcome === 'stalled' ? this.now() : this.climbAskedAt),
      to: stream?.profile ?? null,
      outcome,
      detail,
      mbps: this.climbMbps,
      tookMs:
        stream !== null && (outcome === 'up' || outcome === 'down')
          ? Math.round(this.now() - this.climbAskedAt)
          : null,
      codecPath: stream?.picture?.codecPath ?? null,
    })
    if (this.next?.cause === 'climb') {
      this.next.stream.close()
      this.next = null
      this.keepShowing()
    }
  }

  /** The stream that failed had taken the screen already: the one before it starts again. */
  private keepShowing(): void {
    const { main, sink } = this
    if (main !== null && sink !== null && sink.activeFeed !== main.feed.id) {
      void this.attach('glance')
    }
  }

  /** Told all the time while the picture stands still. */
  private onStanding(feed: number, { forMs, isNew }: StandingPicture): void {
    if (this.isHidden || this.isOver) return
    // The hub said what the picture waits for.
    if ((this.main?.waitingFor ?? null) !== null) return this.sink?.excuseStall()
    if (isNew) return this.onStalled(feed)
    if (forMs >= FROZEN_MS) this.onFrozen(feed)
  }

  private onFrozen(feed: number): void {
    const { main, next } = this
    // A new stream is on its way already.
    if (main?.isShown !== true || main.feed.id !== feed || next?.cause === 'step-back') return
    if (next?.cause === 'climb') this.climbOver('did-not-start', 'frozen')
    else if (this.climb === 'trying') this.climb = 'over'
    this.isThawing = true
    this.failed({ reason: 'frozen', detail: null, leastMs: 0 })
  }

  /** The buffer or the decoder gave up: another player in the same element. */
  private onBroken(choice: MediaSourceChoice, detail: string, codec: string | null): void {
    // A decoder that said yes and broke is not asked for the same again.
    if (codec !== null) this.answers.failed(codec)
    this.closeStreams()
    this.input.events.blanked()
    this.sink?.close()
    this.sink = this.sinkOf(choice)
    this.failed({ reason: 'buffer-error', detail, leastMs: 0 })
  }

  private onStalled(feed: number): void {
    const { main } = this
    // While a stream is opened again the silence is explained, and has its own deadline.
    if (main === null || !main.isShown || main.feed.id !== feed) return
    if (this.next?.cause === 'step-back') return
    // One without a smaller picture to go to is left alone: it moves again, or it is frozen.
    if (this.climb !== 'up') return
    this.climbOver('stalled', null, main)
    this.isThawing = true
    this.change(START_PROFILE, 'step-back')
  }

  private onFailed(stream: ViewStream, failure: StreamFailure): void {
    if (this.next?.stream === stream) return this.changeFailed(this.next.cause, failure)
    if (this.main !== stream) return
    this.main = null
    if (failure.kind === 'lost') return this.onLost(failure.end)
    if (failure.kind === 'refused') return this.onRefused(stream, failure)
    // It was woken for nobody's picture. One attempt is the person's, not all that follow.
    if (failure.kind === 'late' && stream.waitingFor === 'waking') this.isAwaited = false
    this.failed(failureOf(failure))
  }

  private onRefused(
    { connection }: ViewStream,
    refused: Extract<StreamFailure, { kind: 'refused' }>,
  ): void {
    const { reason, codec, retryAfterS } = refused.refusal
    if (!this.askedAgain && isStaleAnswer(reason, this.now() - connection.since)) {
      this.askedAgain = true
      this.input.link.giveUp(connection)
      return void this.attach('play')
    }
    // The hub has no other stream for a decoder that broke once.
    if (reason === 'codec-unsupported' && this.answers.forgive(codec ?? undefined)) {
      return this.failed({ reason: 'buffer-error', detail: reason, leastMs: 0 })
    }
    switch (verdictOf(reason)) {
      case 'missing':
        return this.leave('command', reason)
      case 'final':
        return this.ends(reason, true)
      case 'asleep':
        return this.onAsleep(reason, retryAfterS)
      case 'failure':
        return this.failed(failureOf(refused))
    }
  }

  private onAsleep(reason: string, retryAfterS: number | null): void {
    // It fell asleep under somebody who looks at it: it is woken for them, once.
    if (this.isThawing && reason === 'battery-asleep') {
      this.isThawing = false
      return void this.attach('play')
    }
    this.trouble.excused()
    if (retryAfterS !== null) {
      return this.askAgainIn(retryAfterS * 1000, () => void this.attach('play'))
    }
    this.ends(reason, false)
  }

  private onLost(end: ConnectionEnd): void {
    if (!isQuietEnd(end) || this.isHidden) {
      return this.failed(failureOf({ kind: 'lost', end }), 'link')
    }
    this.closeStreams()
    if (this.climb === 'trying') this.climb = 'none'
    void this.attach(this.intent)
  }

  private changeFailed(cause: ChangeCause, failure: StreamFailure): void {
    const { stream } = this.next ?? {}
    const { reason, detail, leastMs } = failureOf(failure)
    if (cause === 'climb') return this.climbOver('did-not-start', detail, stream ?? null)
    this.next = null
    // The connection is gone for the stream that is shown as well: that one tells.
    if (failure.kind === 'lost') {
      if (cause === 'new-address') return
      if (this.main?.connection.isOpen === false) return
    }
    // The picture that is shown goes on: at its old address, or in its old quality.
    if (cause === 'new-address') return this.keepShowing()
    if (cause === 'step-back') {
      return this.failed({ reason, detail: `step back: ${detail}`, leastMs })
    }
    this.qualityFailed(failure)
  }

  /** The picture goes on in the old quality meanwhile. */
  private qualityFailed(failed: StreamFailure): void {
    const { main, sink } = this
    const failure = failureOf(failed)
    const { reason, detail } = failure
    // The stream that failed had taken the screen already.
    if (main === null || sink?.activeFeed !== main.feed.id) return this.failed(failure)
    const wanted = this.profile
    this.profile = main.profile
    if (failed.kind === 'refused' && verdictOf(failed.refusal.reason) !== 'failure') return
    const againInMs = this.qualityPace.next(failure.leastMs)
    this.input.events.trouble({ reason, detail, failures: 1, againInMs })
    this.askAgainIn(againInMs, () => {
      if (this.main?.isShown === true) this.change(wanted, 'quality')
    })
  }
}
