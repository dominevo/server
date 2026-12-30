/**
 * One view, live or in a recording: which stream it shows, and how it gets its picture back when that
 * stream, the connection or the decoder lets it down. The rules for a second stream, for "Automatic"
 * and for a picture that stands are of a live one; a recording has `timeline`. It hands over to the
 * other transport for what is missing here, never for a failure. It draws nothing.
 */
import type { MediaFeature, MediaQuality } from '@dominevo/types/media-protocol'
import type { Acquired, ConnectionEnd, MediaConnection } from '../connection'
import {
  DecoderAnswers,
  findMediaSource,
  LiveSink,
  type MediaSourceChoice,
  type StandingPicture,
} from '../sink'
import { Appointments } from './appointments'
import { type ClimbReport, climbReport, climbTarget, START_PROFILE } from './climb'
import { nextFrame } from './finger-pace'
import { decidesItself, QualityChoice } from './quality-choice'
import {
  type Failure,
  failureOf,
  FROZEN_MS,
  type HandOverReason,
  isDenied,
  isQuietEnd,
  type MissingFunction,
  verdictOf,
} from './reasons'
import { OpeningLog } from './opening-log'
import type { ChangeCause, LiveSessionInput, OpeningReport } from './session-types'
import { asksForSignOfLife } from './sign-of-life'
import type { TimelineCommands } from './timeline-news'
import { TroubleLog, type TryingAgain } from './trouble-log'
import { type OpenedPicture, type StreamFailure, ViewStream, type WaitingFor } from './view-stream'
import { UnknownCamera } from './unknown-camera'
import { ViewSound } from './view-sound'
import { ViewTimeline } from './view-timeline'
import { WAKING_ASK_MS, WakePass } from './wake-pass'

export class LiveSession {
  private readonly now: () => number
  private readonly startedAt: number
  private readonly trouble: TroubleLog
  private readonly answers: DecoderAnswers
  private readonly choice: MediaSourceChoice | null
  private readonly stopMoving: () => void
  private readonly plan = new Appointments()
  private readonly unknown: UnknownCamera
  private sink: LiveSink | null = null
  private readonly wanted: QualityChoice
  /** Asked of the hub for the stream that is shown, or being opened to be. */
  private profile: MediaQuality
  private main: ViewStream | null = null
  private next: { readonly stream: ViewStream; readonly cause: ChangeCause } | null = null
  private readonly log: OpeningLog
  private readonly time: ViewTimeline
  /** `none`: not tried. `over`: held, failed or stepped back, and not tried again. */
  private climb: 'none' | 'trying' | 'up' | 'over' = 'none'
  private climbAskedAt = 0
  private climbMbps: number | null = null
  private attempt = 0
  /** Ends the wait for the connection of an attempt that is over. */
  private attaching: AbortController | null = null
  private readonly wake: WakePass
  private readonly sound: ViewSound
  private hasStarted = false
  /** Nothing is tried until a person asks. */
  private hasEnded = false
  private isOver = false

  constructor(private readonly input: LiveSessionInput) {
    this.now = input.now ?? ((): number => performance.now())
    this.startedAt = this.now()
    this.log = new OpeningLog(this.since)
    const { quality, viewSize, random } = input
    this.wanted = new QualityChoice({ quality, viewSize: () => viewSize(), random })
    this.profile = input.quality
    const { mediaSource } = input
    this.choice = mediaSource === undefined ? findMediaSource() : mediaSource
    this.answers =
      input.answers ?? new DecoderAnswers((mime) => this.choice?.canPlay(mime) === true)
    this.trouble = new TroubleLog(this.now, (state) => this.tell(state), input.random)
    this.wake = new WakePass(this.now)
    this.unknown = new UnknownCamera({
      link: input.link,
      now: this.now,
      asksNow: () => {
        // The picture is gone already, and the answer may take long.
        input.events.state({ state: 'connecting', waitingFor: null })
        this.attachUnlessAway()
      },
      attaches: () => this.attachUnlessAway(),
      ends: () => this.ends('not-found', false),
      later: (failure, run) => this.plan.askAgainIn(this.trouble.pauseAfter(failure), run),
    })
    this.time = new ViewTimeline({
      start: input.start ?? { kind: 'live' },
      sink: () => this.sink,
      isServed: () => this.hubServes('recorded'),
      reopens: () => this.reopens(),
      leavesLive: () => this.leavesLive(),
      isLiveAgain: () => this.isLiveAgain(),
      staysRecorded: () => this.wanted.fitsRecording(this.main, this.profile),
      asksForLive: () => this.wake.asked(),
      profileRefused: () => this.profileRefused(),
      isFrozen: () => this.failed({ reason: 'frozen', detail: null, leastMs: 0 }),
      tell: (news) => input.events.timeline(news),
      nextFrame: input.nextFrame ?? nextFrame,
      now: this.now,
    })
    this.sound = new ViewSound({
      choice: this.choice,
      isMuted: input.isMuted !== false,
      makeElement: input.makeAudioElement ?? ((): HTMLAudioElement => new Audio()),
      pictureNow: () => this.sink?.moment ?? null,
      holdPicture: (ms) => this.sink?.waitsForSound(ms),
      changed: () => {
        this.main?.fitsSound()
        this.next?.stream.fitsSound()
      },
      tell: (news) => input.events.sound(news),
      sinceStart: () => this.since(),
      isServed: () => this.hubServes('sound'),
      now: this.now,
      ...(input.random === undefined ? {} : { random: input.random }),
    })
    this.stopMoving = input.link.onMoved(() => this.change(this.profile, 'new-address'))
  }

  start(): void {
    this.input.events.state({ state: 'connecting', waitingFor: null })
    if (this.choice === null) return this.leave('no-media-source')
    this.hasStarted = true
    this.log.begins(this.choice.api)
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
        drawn: (picture) => this.time.drawn(picture),
        stalled: (feed, standing) => this.onStanding(feed, standing),
        failed: (detail, codec) => this.onBroken(detail, codec),
      },
      this.now,
    )
  }

  /** The same for the life of the session. Any of it may be asked at any time. */
  get timeline(): TimelineCommands {
    return this.time
  }

  private hubServes(feature: MediaFeature): boolean | null {
    const { hubWord } = this.input.link
    return hubWord?.features.includes(feature) ?? null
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
    return this.log.with(this.main)
  }

  /** A person chose a quality: another one, or again the one that was refused. */
  setQuality(quality: MediaQuality): void {
    if (this.isOver || (quality === this.wanted.quality && !this.isChoiceMissing)) return
    this.wanted.chosen(quality)
    this.climb = 'none'
    // It was for the quality before.
    if (this.main !== null) this.plan.stopAsking()
    if (!this.time.isLive && this.main?.isOpened === true) {
      this.profile = quality
      // The hub takes none on its way to the live picture: it is asked for when that is there.
      return this.time.isRecorded ? this.wanted.fitsRecording(this.main, quality) : undefined
    }
    if (this.main?.isShown !== true) {
      this.profile = quality
      this.wake.asked()
      if (this.main !== null || this.hasEnded) void this.attach()
      return
    }
    if (quality !== 'auto' || decidesItself(this.main.connection)) {
      this.wake.asked()
      this.wanted.leastMs = 0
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
    return this.wanted.isMissing(this.profile, this.main)
  }

  /** The view is drawn in another size. The hub hears of it when that changes what it would do. */
  resized(): void {
    if (!this.isOver) this.wanted.resized(() => this.fitsView())
  }

  private fitsView(): void {
    // Whatever is on its way is looked at when it is shown.
    if (this.isOver || this.main?.isShown !== true || this.next !== null) return
    const { wanted } = this
    if (this.plan.isAsking || !wanted.isOfOldSize(this.main)) return
    wanted.leastMs = 0
    this.askForChoice()
  }

  private askForChoice(): void {
    if (!this.time.isLive || this.plan.isAway(() => this.askForChoice())) return
    // Without a picture that one comes first, and the choice after it.
    const { quality } = this.wanted
    if (this.main?.isShown !== true || (quality === 'auto' && !this.isChoiceMissing)) return
    this.change(quality, 'quality')
  }

  /** @param isAsked by a person. Else the app came back, or its network: no camera is woken for that. */
  reconnect(isAsked = true): void {
    if (this.isOver) return
    if (isAsked) this.wake.asked()
    this.unknown.startOver()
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
    if (this.plan.isAsking && this.main === null) void this.attach()
  }

  hidden(): void {
    this.plan.isHidden = true
    this.wake.lapse()
    this.trouble.excused()
  }

  visible(): void {
    const wasHidden = this.plan.isHidden
    this.plan.isHidden = false
    if (this.isOver) return
    this.sink?.resume()
    this.sound.tryNow()
    const whenVisible = this.plan.takeLater()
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
    this.time.close()
    this.sound.close()
    this.stopMoving()
    this.plan.close()
    this.attaching?.abort()
    this.wanted.close()
    this.unknown.close()
    this.trouble.close()
    this.closeStreams()
  }

  private closeStreams(): void {
    this.closeNext()
    this.closeMain()
  }

  private closeNext(): void {
    this.next?.stream.close()
    this.next = null
  }

  private closeMain(): void {
    const { main } = this
    this.main = null
    main?.close()
    this.time.lost()
  }

  private leave(reason: HandOverReason, detail: string | null = null): void {
    if (this.isOver) return
    this.stop()
    this.input.events.handOver(reason, detail, this.log.report)
  }

  private tell(state: TryingAgain): void {
    if (!this.plan.isHidden && !this.isOver) this.input.events.state(state)
  }

  /**
   * The view has no picture and gets it back here, with the last one on the screen meanwhile.
   * @param of whose pause comes before the next attempt: the views of a page share the link's.
   */
  private failed(failure: Failure, of: 'view' | 'link' = 'view'): void {
    if (this.isOver) return
    this.plan.stopAsking()
    this.closeStreams()
    if (this.climb === 'trying') this.climb = 'none'
    // A page in the background is slow and sees nothing: it tries again when it is back.
    if (this.plan.isAway('the picture')) return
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
    this.plan.stopAsking()
    this.closeStreams()
    if (this.climb === 'trying') this.climb = 'none'
    this.sound.silence()
    this.sink?.close()
    this.sink = null
    this.input.events.denied()
  }

  /** Over until a person asks. */
  private ends(reason: string, isFinal: boolean): void {
    this.hasEnded = true
    this.trouble.excused()
    this.sound.silence()
    this.time.cannotOpen(reason)
    this.input.events.state({ state: 'error', reason, isFinal })
  }

  // ── The way between the live picture and a recording ──────────────────────

  /** Another stream, from where the timeline is. */
  private reopens(): void {
    if (this.isOver || !this.hasStarted) return
    if (this.hasEnded) this.input.events.state({ state: 'connecting', waitingFor: null })
    this.attachUnlessAway()
  }

  private leavesLive(): void {
    const { main, sink } = this
    if (main === null) return
    this.plan.stopAsking()
    this.closeNext()
    if (this.climb === 'trying') this.climb = 'none'
    // The stream that is given up had taken the screen: the one before it cannot have it back.
    if ((sink?.activeFeed ?? 0) > main.feed.id) this.time.lost()
  }

  private isLiveAgain(): void {
    const { main } = this
    if (main?.isShown !== true) return
    this.wake.satisfied()
    const isLost = this.wanted.isLostOn(main, this.profile)
    if (isLost) this.profile = main.profile
    this.climbFrom(main)
    if (isLost) this.askForChoice()
    else this.asksForChoiceLater()
    this.fitsView()
  }

  private profileRefused(): void {
    this.main?.profileRefused()
    this.profile = this.main?.profile ?? this.profile
  }

  private readonly since = (at: number = this.now()): number => Math.round(at - this.startedAt)

  private tryAgainIn(ms: number): void {
    this.plan.askAgainIn(ms, () => this.attachUnlessAway())
  }

  private attachUnlessAway(): void {
    if (!this.plan.isAway('the picture')) void this.attach()
  }

  /** The stream of the view, new. The last picture stays until its first one is here. */
  private async attach(atOnce = false): Promise<void> {
    this.attempt += 1
    this.hasEnded = false
    const { attempt } = this
    this.plan.stopAsking()
    this.closeStreams()
    this.unknown.leaves()
    this.attaching?.abort()
    this.attaching = new AbortController()
    const { signal } = this.attaching
    const taken = await this.input.link.acquire({ signal, atOnce })
    if (attempt !== this.attempt || this.isOver) return
    if (!taken.ok) return this.notConnected(taken)
    if (this.plan.isAway('the picture')) return
    const { connection, warm } = taken
    this.log.connected(connection, warm)
    // It is said, and nothing live is opened in its place.
    const isRecorded = this.time.start.kind === 'recorded'
    if (isRecorded && !connection.features.includes('recorded')) {
      return this.ends('command-unsupported', true)
    }
    if (warm) {
      const within = asksForSignOfLife(connection, this.now)
      this.plan.after(within.ms, () => within.isMissing() && this.input.link.giveUp(connection))
    }
    const stream = this.streamOf(connection, this.profile)
    if (stream === null) return
    this.main = stream
    this.time.opensOn(stream)
    stream.open()
  }

  private notConnected(taken: Extract<Acquired, { ok: false }>): void {
    if (taken.kind === 'cannot') return this.leave(taken.limit)
    if (taken.kind === 'forbidden') return this.denied('scope')
    this.failed({ reason: taken.failure, detail: taken.detail, leastMs: 0 }, 'link')
  }

  private streamOf(connection: MediaConnection, asked: MediaQuality): ViewStream | null {
    const { answers, now, input, choice } = this
    const profile = this.wanted.askedOn(connection, asked)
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
      timeline: this.time,
      now,
      events: {
        opened: () => {
          this.wake.opened()
          this.sound.streams()
        },
        waiting: (waitedFor) => this.onWaiting(stream, waitedFor),
        served: (picture) => this.onServed(stream, picture),
        sound: () => {
          if (stream === this.main) this.sound.hubSaid(stream.soundWord)
        },
        shown: () => undefined,
        attached: ({ source }) => {
          if (stream === this.main) this.log.attached(source)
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
    this.log.waited(waitedFor)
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
    const report = this.log.drawn(main)
    if (report !== null) this.input.events.drawn(report)
    this.isLiveAgain()
  }

  /** The picture came back in another quality than the chosen one. */
  private asksForChoiceLater(): void {
    const { leastMs } = this.wanted
    if (!this.time.isLive) return
    if (leastMs === null || !this.isChoiceMissing) return
    if (this.next !== null || this.plan.isAsking) return
    this.plan.askAgainIn(this.wanted.nextPause(leastMs), () => this.askForChoice())
  }

  private isShowing(): void {
    this.trouble.shown()
    this.wake.satisfied()
  }

  private climbFrom(shown: ViewStream): void {
    if (!this.time.isLive) return
    if (this.wanted.quality !== 'auto' || this.climb !== 'none' || decidesItself(shown.connection))
      return
    void this.tryToClimb(shown)
  }

  /** The other stream is on the screen: the one before it goes at once. */
  private changed(stream: ViewStream, cause: ChangeCause): void {
    this.next = null
    this.closeMain()
    this.main = stream
    this.time.goesOnWith(stream)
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
    this.closeNext()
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
    if (taken.connection === this.main.connection || this.plan.isAway('the picture')) return
    if (this.main.isShown && this.time.isLive)
      return this.openBeside(taken.connection, profile, 'new-address')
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
    if (!this.time.isLive || this.plan.isAway(measuresAgain)) {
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
    const { climbMbps: mbps, climbAskedAt: askedAt } = this
    const end = { outcome, detail, mbps, stream, askedAt, now: this.now() }
    this.input.events.climbed(climbReport(end, this.since))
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
    if (this.plan.isHidden || this.isOver) return
    // The hub said what the picture waits for.
    if ((this.main?.waitingFor ?? null) !== null) return this.sink?.excuseStall()
    if (this.time.isRecorded) return this.time.standing(forMs)
    if (this.time.isGoingLive) return this.sink?.excuseStall()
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
      if (reason !== 'not-found') return this.denied(reason)
      this.removesPicture()
      return this.unknown.said(stream.connection)
    }
    if (this.next?.stream === stream) return this.changeFailed(this.next.cause, failure)
    if (this.main !== stream) return
    this.main = null
    this.time.lost()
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
        // The other transport is no answer to a recording that this hub cannot send here.
        return stream.startsRecorded ? this.ends(reason, true) : this.leave('command', reason)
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
    if (!isQuietEnd(end) || this.plan.isHidden) {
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
    this.wanted.leastMs = mayAsk ? failure.leastMs : null
    if (main !== null) this.profile = main.profile
    // The stream that failed had taken the screen already.
    if (main === null || sink?.activeFeed !== main.feed.id) return this.failed(failure)
    // They have a picture. What asks for the quality from now on is the view, not the person.
    this.wake.lapse()
    if (!mayAsk) return
    const againInMs = this.wanted.nextPause(failure.leastMs)
    this.input.events.trouble({ reason, detail, failures: 1, againInMs })
    this.plan.askAgainIn(againInMs, () => this.askForChoice())
  }
}
