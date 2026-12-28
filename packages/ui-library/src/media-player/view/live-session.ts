/**
 * One live view: which stream it shows, what it does when that stream, the connection or the
 * decoder lets it down, and when it hands over to the other transport. It draws nothing and knows
 * no framework.
 */
import type { CamProfile } from '@dominevo/types'
import type { MediaQuality } from '@dominevo/types/media-protocol'
import type { ConnectionEnd, HubLink, MediaConnection } from '../connection'
import {
  DecoderAnswers,
  findMediaSource,
  LiveSink,
  type MediaSourceChoice,
  type StandingPicture,
} from '../sink'
import { type ClimbReport, climbTarget, START_PROFILE } from './climb'
import {
  type FallbackReason,
  FREEZES_MAX,
  FROZEN_MS,
  GIVE_UP_FROZEN_MS,
  isQuietEnd,
  isStaleAnswer,
  LOSSES_MAX,
  STALLS_MAX,
  Strikes,
} from './fallback'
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
  /** Nothing to be shown, and the other transport would say the same. */
  | { readonly state: 'error'; readonly reason: string }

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
  /** Once, and the last thing it says. The last picture stays until `close`. */
  fallback(reason: FallbackReason, detail: string | null, report: OpeningReport): void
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
const SOURCE_AGAIN_MS = [1_000, 2_000, 4_000, 8_000] as const

const startOf = (quality: MediaQuality): CamProfile =>
  quality === 'auto' ? START_PROFILE : quality

export class LiveSession {
  private readonly now: () => number
  private readonly startedAt: number
  private readonly stalls = new Strikes(STALLS_MAX)
  private readonly losses = new Strikes(LOSSES_MAX)
  private readonly freezes = new Strikes(FREEZES_MAX)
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
  /** Until the camera is asked for again, because the hub said so. */
  private againTimer: ReturnType<typeof setTimeout> | null = null
  /** The hub said why there is no picture; it is over with the next one. */
  private isExplained = false
  private sourceLost = 0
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
    this.stopMoving = input.link.onMoved(() => this.change(this.profile, 'new-address'))
  }

  start(): void {
    this.input.events.state({ state: 'connecting', waitingFor: null })
    if (this.choice === null) return this.fallBack('no-media-source')
    this.report = { ...this.report, mediaSource: this.choice.api }
    this.sink = new LiveSink(
      this.input.video,
      this.choice,
      {
        shown: (feed) => this.onShown(feed),
        stalled: (feed, standing) => this.onStanding(feed, standing),
        failed: (detail, codec) => {
          // A decoder that said yes and broke is not asked for the same again.
          if (codec !== null) this.answers.failed(codec)
          this.fallBack('buffer-error', detail)
        },
      },
      this.now,
    )
    void this.attach('play')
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
    this.sink?.excuseStall()
    this.input.events.state({ state: 'connecting', waitingFor: null })
    void this.attach('play')
  }

  hidden(): void {
    this.isHidden = true
  }

  visible(): void {
    this.isHidden = false
    if (this.isOver) return
    this.sink?.resume()
    if (!this.attachWhenVisible) return
    this.attachWhenVisible = false
    void this.attach(this.intent)
  }

  /** The owner needs what only the other transport has. */
  handOver(reason: FallbackReason, detail: string | null = null): void {
    this.fallBack(reason, detail)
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

  private fallBack(reason: FallbackReason, detail: string | null = null): void {
    if (this.isOver) return
    this.stop()
    this.input.events.fallback(reason, detail, this.report)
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
    this.againTimer = setTimeout(run, ms)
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
  private async attach(intent: 'play' | 'glance'): Promise<void> {
    this.attempt += 1
    const { attempt } = this
    this.stopAsking()
    this.closeStreams()
    const taken = await this.input.link.acquire()
    if (attempt !== this.attempt || this.isOver) return
    if (!taken.ok) return this.cannotOpen(taken.failure, taken.detail)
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

  /** A page in the background is slow and sees nothing: it tries again when it is back. */
  private cannotOpen(reason: FallbackReason, detail: string): void {
    if (this.isHidden) this.attachWhenVisible = true
    else this.fallBack(reason, detail)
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
    this.sourceLost = 0
    this.input.events.state({ state: 'playing' })
    if (!this.wasDrawn) this.firstDrawn(main)
    this.climbFrom(main)
  }

  private isShowing(): void {
    this.isExplained = false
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

  /** The hub said what the picture waits for, or that the camera is gone: it is waited for. */
  private get isWaitExplained(): boolean {
    const { main, next } = this
    const steppingBack = next?.cause === 'step-back' ? next.stream : null
    return (
      this.isExplained || (main?.waitingFor ?? null) !== null || steppingBack?.waitingFor != null
    )
  }

  /**
   * Told all the time while the picture stands still, also while a stream is being opened again: one
   * new stream, then the other transport, and never later than the watchdog of that one would act.
   */
  private onStanding(feed: number, { forMs, isNew }: StandingPicture): void {
    if (this.isHidden || this.isOver) return
    if (this.isWaitExplained) return this.sink?.excuseStall()
    if (forMs >= GIVE_UP_FROZEN_MS) return this.fallBack('stalls', 'frozen')
    if (isNew) return this.onStalled(feed)
    if (forMs >= FROZEN_MS) this.onFrozen(feed)
  }

  private onFrozen(feed: number): void {
    const { main, next } = this
    // A new stream is on its way already.
    if (main?.isShown !== true || main.feed.id !== feed || next?.cause === 'step-back') return
    if (this.freezes.strike(this.now())) return this.fallBack('stalls', 'frozen')
    if (next?.cause === 'climb') this.climbOver('did-not-start', 'frozen')
    else if (this.climb === 'trying') this.climb = 'over'
    this.isThawing = true
    this.input.events.state({ state: 'connecting', waitingFor: null })
    void this.attach('glance')
  }

  private onStalled(feed: number): void {
    const { main } = this
    // While a stream is opened again the silence is explained, and has its own deadline.
    if (main === null || !main.isShown || main.feed.id !== feed) return
    if (this.next?.cause === 'step-back') return
    if (this.climb === 'up') {
      this.climbOver('stalled', null, main)
      this.freezes.strike(this.now())
      this.isThawing = true
      return this.change(START_PROFILE, 'step-back')
    }
    if (this.stalls.strike(this.now())) this.fallBack('stalls')
  }

  private onFailed(stream: ViewStream, failure: StreamFailure): void {
    if (this.next?.stream === stream) return this.changeFailed(this.next.cause, failure)
    if (this.main !== stream) return
    this.main = null
    switch (failure.kind) {
      case 'late':
        return this.cannotOpen('no-picture', failure.detail)
      case 'lost':
        return this.onLost(failure.end)
      case 'ended':
        if (failure.fallback) return this.fallBack('hub-asked', failure.reason)
        return this.sourceAgain()
      case 'refused':
        return this.onRefused(stream, failure)
    }
  }

  private onRefused(
    { connection }: ViewStream,
    { refusal }: Extract<StreamFailure, { kind: 'refused' }>,
  ): void {
    const { reason, fallback, retryAfterS } = refusal
    if (fallback) return this.fallBack('hub-asked', reason)
    // It fell asleep under somebody who looks at it. The other transport wakes it.
    if (this.isThawing && reason === 'battery-asleep') return this.fallBack('stalls', reason)
    if (!this.askedAgain && isStaleAnswer(reason, this.now() - connection.since)) {
      this.askedAgain = true
      this.input.link.giveUp(connection)
      return void this.attach('play')
    }
    this.isExplained = true
    if (retryAfterS !== null) {
      return this.askAgainIn(retryAfterS * 1000, () => void this.attach('play'))
    }
    this.input.events.state({ state: 'error', reason })
  }

  private onLost(end: ConnectionEnd): void {
    this.next?.stream.close()
    this.next = null
    if (this.climb === 'trying') this.climb = 'none'
    if (this.isHidden) {
      this.attachWhenVisible = true
      return
    }
    if (!isQuietEnd(end) && this.losses.strike(this.now())) {
      return this.fallBack('connection-lost', end)
    }
    if (!isQuietEnd(end)) this.input.events.state({ state: 'connecting', waitingFor: null })
    void this.attach(this.intent)
  }

  /** The camera went away. The other transport has the same camera, so it is waited for here. */
  private sourceAgain(): void {
    this.input.events.state({ state: 'connecting', waitingFor: null })
    const ms = SOURCE_AGAIN_MS[Math.min(this.sourceLost, SOURCE_AGAIN_MS.length - 1)] ?? 0
    this.sourceLost += 1
    this.isExplained = true
    this.askAgainIn(ms, () => {
      if (this.isHidden) this.attachWhenVisible = true
      else void this.attach(this.intent)
    })
  }

  private changeFailed(cause: ChangeCause, failure: StreamFailure): void {
    const { stream } = this.next ?? {}
    const detail = detailOf(failure)
    if (cause === 'climb') return this.climbOver('did-not-start', detail, stream ?? null)
    this.next = null
    // The connection is gone for the stream that is shown as well: that one tells.
    if (failure.kind === 'lost') {
      if (cause === 'new-address') return
      if (this.main?.connection.isOpen === false) return
    }
    // The picture that is shown goes on: at its old address, or in its old quality.
    if (cause === 'new-address') return this.keepShowing()
    if (cause === 'step-back') return this.fallBack('no-picture', `step back: ${detail}`)
    if (failure.kind === 'refused' && !failure.refusal.fallback) {
      this.profile = this.main?.profile ?? this.profile
      return
    }
    this.fallBack(failure.kind === 'late' ? 'no-picture' : 'hub-asked', detail)
  }
}

function detailOf(failure: StreamFailure): string {
  switch (failure.kind) {
    case 'refused':
      return failure.refusal.reason
    case 'ended':
      return failure.reason
    case 'late':
      return failure.detail
    case 'lost':
      return failure.end
  }
}
