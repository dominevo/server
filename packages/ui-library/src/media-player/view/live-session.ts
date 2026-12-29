/**
 * One live view: which stream it shows, and how it gets its picture back when that stream, the
 * connection or the decoder lets it down. It hands over to the other transport for what is missing
 * here, never for a failure. It draws nothing and knows no framework.
 */
import type { MediaQuality } from '@dominevo/types/media-protocol'
import { type Acquired, type ConnectionEnd, type MediaConnection, RetryPace } from '../connection'
import {
  DecoderAnswers,
  findMediaSource,
  LiveSink,
  type MediaSourceChoice,
  type StandingPicture,
} from '../sink'
import { type ClimbReport, climbTarget, isTile, START_PROFILE } from './climb'
import {
  type Failure,
  failureOf,
  FROZEN_MS,
  type HandOverReason,
  isDenied,
  isQuietEnd,
  isStaleAnswer,
  type MissingFunction,
  UNKNOWN_LEAST_MS,
  verdictOf,
} from './reasons'
import {
  type ChangeCause,
  type LiveSessionInput,
  NOTHING_YET,
  type OpeningReport,
} from './session-types'
import { TroubleLog, type TryingAgain } from './trouble-log'
import { type OpenedPicture, type StreamFailure, ViewStream, type WaitingFor } from './view-stream'
import { ViewSound } from './view-sound'
import { WAKING_ASK_MS, WakePass } from './wake-pass'

/** A tap on a connection that may be dead: no sign of life by then, and another one is made. */
export const SIGN_OF_LIFE_MS = 300
/** The most a dead connection may cost a tap, however far away the hub is. */
export const SIGN_OF_LIFE_MAX_MS = 1_500
/** Twice the way there and back. A way that was not measured yet may be a long one. */
export const signOfLifeWithin = (roundTripMs: number | null): number =>
  roundTripMs === null
    ? SIGN_OF_LIFE_MAX_MS
    : Math.min(SIGN_OF_LIFE_MAX_MS, Math.max(SIGN_OF_LIFE_MS, 2 * roundTripMs))

/** A view that is turned or opened passes many sizes on the way. */
export const VIEW_STEADY_MS = 1_000

const decidesItself = ({ features }: MediaConnection): boolean => features.includes('auto')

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
  /** What the person chose, whatever plays. */
  private quality: MediaQuality
  /**
   * The chosen quality is not the one that plays, and the hub may be asked for it again after so long.
   * `null`: it plays, or this device cannot show it.
   */
  private choiceLeastMs: number | null = null
  /** Asked of the hub for the stream that is shown, or being opened to be. */
  private profile: MediaQuality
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
  /** Until the size of the view counts as steady. */
  private viewTimer: ReturnType<typeof setTimeout> | null = null
  /** Until the next attempt. */
  private againTimer: ReturnType<typeof setTimeout> | null = null
  private wasDrawn = false
  private readonly wake: WakePass
  private readonly sound: ViewSound
  /** Nothing is tried until a person asks. */
  private hasEnded = false
  private askedAgain = false
  /** Its hub does not know the camera, and never will on this connection. */
  private unknownOn: MediaConnection | null = null
  private stopWaitingForEnd: (() => void) | null = null
  private isHidden = false
  /** What the page was about to open when it was found away. */
  private whenVisible: 'the picture' | (() => void) | null = null
  private isOver = false

  constructor(private readonly input: LiveSessionInput) {
    this.now = input.now ?? ((): number => performance.now())
    this.startedAt = this.now()
    this.quality = input.quality
    this.profile = input.quality
    const { mediaSource } = input
    this.choice = mediaSource === undefined ? findMediaSource() : mediaSource
    this.answers =
      input.answers ?? new DecoderAnswers((mime) => this.choice?.canPlay(mime) === true)
    this.trouble = new TroubleLog(this.now, (state) => this.tell(state), input.random)
    this.wake = new WakePass(this.now)
    this.qualityPace = new RetryPace(input.random)
    this.sound = new ViewSound({
      choice: this.choice,
      isMuted: input.isMuted !== false,
      makeElement: input.makeAudioElement ?? ((): HTMLAudioElement => new Audio()),
      pictureNow: () => this.sink?.moment ?? null,
      changed: () => {
        this.main?.fitsSound()
        this.next?.stream.fitsSound()
      },
      tell: (news) => input.events.sound(news),
      sinceStart: () => this.since(),
      now: this.now,
      ...(input.random === undefined ? {} : { random: input.random }),
    })
    this.stopMoving = input.link.onMoved(() => this.change(this.profile, 'new-address'))
  }

  start(): void {
    this.input.events.state({ state: 'connecting', waitingFor: null })
    if (this.choice === null) return this.leave('no-media-source')
    this.report = { ...this.report, mediaSource: this.choice.api }
    this.sink = this.sinkOf(this.choice)
    this.trouble.begins()
    if (this.input.isAsked !== false) this.wake.asked()
    this.sound.begin()
    void this.attach(true)
  }

  private sinkOf(choice: MediaSourceChoice): LiveSink {
    return new LiveSink(
      this.input.video,
      choice,
      {
        shown: (feed) => this.onShown(feed),
        stalled: (feed, standing) => this.onStanding(feed, standing),
        failed: (detail, codec) => this.onBroken(detail, codec),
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

  /** A person chose a quality: another one, or again the one that was refused. */
  setQuality(quality: MediaQuality): void {
    if (this.isOver || (quality === this.quality && !this.isChoiceMissing)) return
    this.quality = quality
    this.choiceLeastMs = null
    this.climb = 'none'
    this.qualityPace.reset()
    // It was for the quality before.
    if (this.main !== null) this.stopAsking()
    if (this.main?.isShown !== true) {
      this.profile = quality
      this.wake.asked()
      if (this.main !== null || this.hasEnded) void this.attach()
      return
    }
    if (quality !== 'auto' || this.isHubsToDecide) {
      this.wake.asked()
      this.choiceLeastMs = 0
      return this.askForChoice()
    }
    // What is shown stays until the link was measured.
    void this.tryToClimb(this.main)
  }

  /**
   * The one switch for the sound of the view; it starts muted. Call it again, best from a touch, when
   * the browser blocked it. The picture's own element always stays muted.
   */
  setMuted(isMuted: boolean): void {
    this.sound.setMuted(isMuted)
  }

  private get isChoiceMissing(): boolean {
    if (this.quality !== 'auto') return this.quality !== this.profile
    return this.isHubsToDecide && (this.profile !== 'auto' || this.isOfOldSize)
  }

  private get isHubsToDecide(): boolean {
    return this.main !== null && decidesItself(this.main.connection)
  }

  /** The hub was told of a tile that is a large view now, or the other way round. */
  private get isOfOldSize(): boolean {
    const size = this.input.viewSize()
    if (this.main?.profile !== 'auto' || size === null) return false
    return isTile(size) !== isTile(this.main.view)
  }

  /** The view is drawn in another size. The hub hears of it when that changes what it would do. */
  resized(): void {
    if (this.isOver) return
    if (this.viewTimer !== null) clearTimeout(this.viewTimer)
    this.viewTimer = setTimeout(() => this.fitsView(), VIEW_STEADY_MS)
  }

  private fitsView(): void {
    // Whatever is on its way is looked at when it is shown.
    if (this.isOver || this.main?.isShown !== true || this.next !== null) return
    if (this.quality !== 'auto' || this.againTimer !== null || !this.isOfOldSize) return
    this.choiceLeastMs = 0
    this.askForChoice()
  }

  private askForChoice(): void {
    if (this.isAway(() => this.askForChoice())) return
    // Without a picture that one comes first, and the choice after it.
    if (this.main?.isShown !== true || (this.quality === 'auto' && !this.isChoiceMissing)) return
    this.change(this.quality, 'quality')
  }

  /** @param isAsked by a person. Else the app came back, or its network: no camera is woken for that. */
  reconnect(isAsked = true): void {
    if (this.isOver) return
    if (isAsked) this.wake.asked()
    this.askedAgain = false
    this.sink?.excuseStall()
    this.trouble.begins()
    this.trouble.startOver()
    this.input.link.tryNow()
    this.input.events.state({ state: 'connecting', waitingFor: null })
    void this.attach()
  }

  /** The network is back: what waits for its next attempt does not wait any longer. */
  tryNow(): void {
    if (this.isOver) return
    this.trouble.startOver()
    this.input.link.tryNow()
    if (this.againTimer !== null && this.main === null) void this.attach()
  }

  hidden(): void {
    this.isHidden = true
    this.wake.lapse()
    this.trouble.excused()
  }

  visible(): void {
    const wasHidden = this.isHidden
    this.isHidden = false
    if (this.isOver) return
    this.sink?.resume()
    const { whenVisible } = this
    this.whenVisible = null
    if (whenVisible === 'the picture') {
      this.trouble.startOver()
      this.input.link.tryNow()
      return void this.attach()
    }
    if (wasHidden) this.tryNow()
    whenVisible?.()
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
    this.sound.close()
    this.stopMoving()
    this.stopAsking()
    this.attaching?.abort()
    if (this.viewTimer !== null) clearTimeout(this.viewTimer)
    this.stopWaitingForEnd?.()
    this.trouble.close()
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    this.closeStreams()
  }

  /**
   * Asked after every wait: a page that is away opens nothing.
   * @param later what it does when it is back; the picture itself comes before anything beside it.
   */
  private isAway(later: 'the picture' | (() => void)): boolean {
    if (!this.isHidden) return false
    if (this.whenVisible !== 'the picture') this.whenVisible = later
    return true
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
    if (this.isAway('the picture')) return
    const againInMs = of === 'link' ? this.input.link.pauseMs : this.trouble.pauseAfter(failure)
    this.input.events.trouble(this.trouble.failed(failure, againInMs))
    this.input.events.state(this.trouble.message ?? { state: 'connecting', waitingFor: null })
    if (of === 'link') return void this.attach()
    this.tryAgainIn(againInMs)
  }

  /** The right is gone, or never was: the picture goes with it. */
  private denied(reason: string): void {
    this.removesPicture()
    this.ends(reason, true)
  }

  private removesPicture(): void {
    this.stopAsking()
    this.closeStreams()
    if (this.climb === 'trying') this.climb = 'none'
    this.sound.silence()
    this.sink?.close()
    this.sink = null
    this.input.events.denied()
  }

  /** No right, no such camera, or a hub that does not know it yet: a new connection may tell. */
  private unknown(connection: MediaConnection): void {
    this.removesPicture()
    this.unknownOn = connection
    this.stopWaitingForEnd = connection.onEnd(() => this.attachUnlessAway())
    const isStale = isStaleAnswer('not-found', this.now() - connection.since)
    if (!this.askedAgain && isStale && !this.isTaken(connection)) {
      this.askedAgain = true
      // The picture is gone already, and the answer may take long.
      this.input.events.state({ state: 'connecting', waitingFor: null })
      return this.attachUnlessAway()
    }
    this.ends('not-found', false)
    this.asksOnAnother()
  }

  private asksOnAnother(): void {
    const failure = { reason: 'refused', detail: 'not-found', leastMs: UNKNOWN_LEAST_MS } as const
    this.askAgainIn(this.trouble.pauseAfter(failure), () => {
      // Other views play on it, and are not cut for this one.
      if (this.isTaken(this.unknownOn)) return this.asksOnAnother()
      this.attachUnlessAway()
    })
  }

  private isTaken(connection: MediaConnection | null): boolean {
    return connection !== null && connection.isOpen && connection.openStreams > 0
  }

  private leavesUnknown(): void {
    const { unknownOn } = this
    this.stopWaitingForEnd?.()
    this.stopWaitingForEnd = null
    this.unknownOn = null
    if (unknownOn?.isOpen === true && !this.isTaken(unknownOn)) this.input.link.giveUp(unknownOn)
  }

  /** Over until a person asks. */
  private ends(reason: string, isFinal: boolean): void {
    this.hasEnded = true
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

  private tryAgainIn(ms: number): void {
    this.askAgainIn(ms, () => this.attachUnlessAway())
  }

  private attachUnlessAway(): void {
    if (!this.isAway('the picture')) void this.attach()
  }

  private stopAsking(): void {
    if (this.againTimer !== null) clearTimeout(this.againTimer)
    this.againTimer = null
    if (this.whenVisible !== 'the picture') this.whenVisible = null
  }

  /** The stream of the view, new. The last picture stays until its first one is here. */
  private async attach(atOnce = false): Promise<void> {
    this.attempt += 1
    this.hasEnded = false
    const { attempt } = this
    this.stopAsking()
    this.closeStreams()
    this.leavesUnknown()
    this.attaching?.abort()
    this.attaching = new AbortController()
    const { signal } = this.attaching
    const taken = await this.input.link.acquire({ signal, atOnce })
    if (attempt !== this.attempt || this.isOver) return
    if (!taken.ok) return this.notConnected(taken)
    if (this.isAway('the picture')) return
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
    const stream = this.streamOf(connection, this.profile)
    this.main = stream
    stream?.open()
  }

  private notConnected(taken: Extract<Acquired, { ok: false }>): void {
    if (taken.kind === 'cannot') return this.leave(taken.limit)
    if (taken.kind === 'forbidden') return this.denied('scope')
    this.failed({ reason: taken.failure, detail: taken.detail, leastMs: 0 }, 'link')
  }

  private wantsSignOfLife(connection: MediaConnection): void {
    const askedAt = this.now()
    connection.ping()
    this.after(signOfLifeWithin(connection.roundTripMs), () => {
      if (connection.isOpen && connection.heardAt < askedAt) this.input.link.giveUp(connection)
    })
  }

  /** What this hub is asked for: "Automatic" is its own where it can, and climbed here where not. */
  private askedOn(connection: MediaConnection, profile: MediaQuality): MediaQuality {
    if (decidesItself(connection)) return this.quality === 'auto' ? 'auto' : profile
    return profile === 'auto' ? START_PROFILE : profile
  }

  private streamOf(connection: MediaConnection, asked: MediaQuality): ViewStream | null {
    const { answers, now, input, choice } = this
    const profile = this.askedOn(connection, asked)
    if (choice === null) return null
    this.sink ??= this.sinkOf(choice)
    const { sink } = this
    const stream: ViewStream = new ViewStream({
      connection,
      sink,
      answers,
      sound: this.sound,
      camera: input.camera,
      profile,
      view: profile === 'auto' ? input.viewSize() : null,
      intent: this.wake.intentOn(connection),
      now,
      events: {
        opened: () => this.wake.opened(),
        waiting: (waitedFor) => this.onWaiting(stream, waitedFor),
        served: (picture) => this.onServed(stream, picture),
        sound: () => {
          if (stream === this.main) this.sound.hubSaid(stream.soundWord)
        },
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
    if (waitedFor === 'waking') this.wake.waking()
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
    this.asksForChoiceLater()
    this.fitsView()
  }

  /** The picture came back in another quality than the chosen one. */
  private asksForChoiceLater(): void {
    if (this.choiceLeastMs === null || !this.isChoiceMissing) return
    if (this.next !== null || this.againTimer !== null) return
    this.askAgainIn(this.qualityPace.next(this.choiceLeastMs), () => this.askForChoice())
  }

  private isShowing(): void {
    this.trouble.shown()
    this.wake.satisfied()
  }

  private climbFrom(shown: ViewStream): void {
    if (this.quality !== 'auto' || this.climb !== 'none' || decidesItself(shown.connection)) return
    void this.tryToClimb(shown)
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
    this.sound.hubSaid(stream.soundWord)
    if (cause !== 'climb') {
      this.climbFrom(stream)
      return this.fitsView()
    }
    this.climbOver(stream.profile === START_PROFILE ? 'down' : 'up', null, stream)
  }

  private change(profile: MediaQuality, cause: ChangeCause): void {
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
      return void this.attach()
    }
    this.openBeside(connection, profile, cause)
  }

  private async moveOver(profile: MediaQuality): Promise<void> {
    const { attempt } = this
    const taken = await this.input.link.acquire()
    if (attempt !== this.attempt || this.isOver || !taken.ok || this.main === null) return
    if (taken.connection === this.main.connection || this.isAway('the picture')) return
    if (this.main.isShown) return this.openBeside(taken.connection, profile, 'new-address')
    void this.attach()
  }

  private openBeside(connection: MediaConnection, profile: MediaQuality, cause: ChangeCause): void {
    const stream = this.streamOf(connection, profile)
    if (stream === null) return
    this.next = { stream, cause }
    stream.open()
  }

  private async tryToClimb(from: ViewStream): Promise<void> {
    this.climb = 'trying'
    const mbps = await this.input.measureLink().catch(() => undefined)
    if (this.isOver || this.climb !== 'trying') return
    const { main } = this
    const measuresAgain = (): void => {
      if (this.main?.isShown === true) this.climbFrom(this.main)
    }
    if (this.isAway(measuresAgain)) {
      this.climb = 'none'
      return
    }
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
    const to = stream?.profile ?? null
    this.input.events.climbed({
      atMs: this.since(outcome === 'stalled' ? this.now() : this.climbAskedAt),
      to: to === 'auto' ? null : to,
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
      void this.attach()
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
    this.failed({ reason: 'frozen', detail: null, leastMs: 0 })
  }

  /**
   * The buffer or the decoder gave up: another player in the same element, made with the next stream.
   * Not before: an element that fails at once would fail again and again, without the pause.
   */
  private onBroken(detail: string, codec: string | null): void {
    // A decoder that said yes and broke is not asked for the same again.
    if (codec !== null) this.answers.failed(codec)
    this.closeStreams()
    this.input.events.blanked()
    this.sink?.close()
    this.sink = null
    this.failed({ reason: 'buffer-error', detail, leastMs: 0 })
  }

  private onStalled(feed: number): void {
    const { main } = this
    // While a stream is opened again the silence is explained, and has its own deadline.
    if (main === null || !main.isShown || main.feed.id !== feed) return
    if (this.next?.cause === 'step-back') return
    // One without a smaller picture to go to is left alone: it moves again, or it is frozen.
    if (this.climb !== 'up' || decidesItself(main.connection)) return
    this.climbOver('stalled', null, main)
    this.change(START_PROFILE, 'step-back')
  }

  private onFailed(stream: ViewStream, failure: StreamFailure): void {
    if (failure.kind === 'refused' && isDenied(failure.refusal.reason)) {
      const { reason } = failure.refusal
      return reason === 'not-found' ? this.unknown(stream.connection) : this.denied(reason)
    }
    if (this.next?.stream === stream) return this.changeFailed(this.next.cause, failure)
    if (this.main !== stream) return
    this.main = null
    if (failure.kind === 'lost') return this.onLost(failure.end)
    if (failure.kind === 'refused') return this.onRefused(stream, failure)
    this.failed(failureOf(failure))
  }

  private onRefused(
    stream: ViewStream,
    refused: Extract<StreamFailure, { kind: 'refused' }>,
  ): void {
    const { reason, codec, retryAfterS } = refused.refusal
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
        return this.onAsleep(stream, reason, retryAfterS)
      case 'failure':
        return this.failed(failureOf(refused))
    }
  }

  private onAsleep({ intent }: ViewStream, reason: string, retryAfterS: number | null): void {
    this.trouble.excused()
    // It was only looked at, over a connection that is known to live by now.
    if (intent === 'glance' && this.wake.isUnused) return void this.attach()
    // The hub said that it wakes it, on a stream that was lost: it is on its way up.
    if (intent === 'glance' && this.wake.isWaking) {
      this.input.events.state({ state: 'connecting', waitingFor: 'waking' })
      return this.tryAgainIn(WAKING_ASK_MS)
    }
    if (retryAfterS !== null) return this.tryAgainIn(retryAfterS * 1000)
    this.ends(reason, false)
  }

  private onLost(end: ConnectionEnd): void {
    if (!isQuietEnd(end) || this.isHidden) {
      return this.failed(failureOf({ kind: 'lost', end }), 'link')
    }
    this.closeStreams()
    if (this.climb === 'trying') this.climb = 'none'
    void this.attach()
  }

  private changeFailed(cause: ChangeCause, failure: StreamFailure): void {
    const { stream } = this.next ?? {}
    const { reason, detail, leastMs } = failureOf(failure)
    if (cause === 'climb') return this.climbOver('did-not-start', detail, stream ?? null)
    this.next = null
    // The connection is gone for the stream that is shown as well: that one tells.
    if (failure.kind === 'lost' && this.main?.connection.isOpen === false) return
    // The picture that is shown goes on: at its old address, or in its old quality.
    if (cause === 'new-address' && stream?.profile === this.main?.profile) return this.keepShowing()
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
    const mayAsk = failed.kind !== 'refused' || verdictOf(failed.refusal.reason) === 'failure'
    this.choiceLeastMs = mayAsk ? failure.leastMs : null
    if (main !== null) this.profile = main.profile
    // The stream that failed had taken the screen already.
    if (main === null || sink?.activeFeed !== main.feed.id) return this.failed(failure)
    // They have a picture. What asks for the quality from now on is the view, not the person.
    this.wake.lapse()
    if (!mayAsk) return
    const againInMs = this.qualityPace.next(failure.leastMs)
    this.input.events.trouble({ reason, detail, failures: 1, againInMs })
    this.askAgainIn(againInMs, () => this.askForChoice())
  }
}
