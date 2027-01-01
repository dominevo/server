/**
 * One view, live, in a recording or in a clip: which stream it shows, and how it gets its picture back when that
 * stream, the connection or the decoder lets it down. The rules for a second stream, for "Automatic"
 * and for a picture that stands are of a live one; a recording has `timeline`. It hands over to the
 * other transport for what is missing here, never for a failure. It draws nothing.
 */
import {
  type MediaFeature,
  type MediaQuality,
  MediaQualitySchema,
} from '@dominevo/types/media-protocol'
import type { MediaConnection } from '../connection'
import { DecoderAnswers, findMediaSource, type MediaSourceChoice } from '../sink'
import { type TalkCommands, ViewTalk } from '../talk'
import { Appointments } from './appointments'
import { Choosing } from './choosing'
import { START_PROFILE } from './climb'
import { Climbing } from './climbing'
import type { ClipCommands } from './clip-news'
import { ClipsOfView } from './clips-of-view'
import { nextFrame } from './finger-pace'
import { decidesItself, QualityChoice } from './quality-choice'
import type { Failure, HandOverReason, MissingFunction } from './reasons'
import { OpeningLog } from './opening-log'
import type { ChangeCause, LiveSessionInput, OpeningReport } from './session-types'
import { asksForSignOfLife } from './sign-of-life'
import type { TimelineCommands } from './timeline-news'
import { StandStill } from './stand-still'
import { StreamBeside } from './stream-beside'
import { StreamFaults } from './stream-faults'
import { TroubleLog, type TryingAgain } from './trouble-log'
import { type LiveClock, type OpenedPicture, ViewStream, type WaitingFor } from './view-stream'
import { UnknownCamera } from './unknown-camera'
import { ViewScreen } from './view-screen'
import { SoundApart } from './sound-apart'
import { ViewSound } from './view-sound'
import type { LentSound, OnSoundTrack, SoundNotLent, SoundTrackOutlook } from './sound-track-news'
import { ViewTimeline } from './view-timeline'
import { WakePass } from './wake-pass'

export class LiveSession {
  private readonly now: () => number
  private readonly startedAt: number
  private readonly trouble: TroubleLog
  private readonly answers: DecoderAnswers
  private readonly choice: MediaSourceChoice | null
  private readonly stopMoving: () => void
  private readonly plan = new Appointments()
  private readonly unknown: UnknownCamera
  private readonly screen: ViewScreen
  private readonly wanted: QualityChoice
  /** Asked of the hub for the stream that is shown, or being opened to be. */
  private profile: MediaQuality
  private main: ViewStream | null = null
  private readonly beside: StreamBeside
  private readonly log: OpeningLog
  private readonly time: ViewTimeline
  private readonly clips: ClipsOfView
  private readonly climb: Climbing
  private readonly choosing: Choosing
  private readonly still: StandStill
  private readonly faults: StreamFaults
  private attempt = 0
  /** Ends the wait for the connection of an attempt that is over. */
  private attaching: AbortController | null = null
  private readonly wake: WakePass
  private readonly sound: ViewSound
  private readonly voice: ViewTalk
  private readonly apart: SoundApart
  private hasStarted = false
  /** Nothing is tried until a person asks. */
  private hasEnded = false
  private isOver = false

  constructor(private readonly input: LiveSessionInput) {
    this.now = input.now ?? ((): number => performance.now())
    this.startedAt = this.now()
    this.log = new OpeningLog(this.since)
    const { quality, viewSize, random, start = { kind: 'live' } } = input
    this.wanted = new QualityChoice({ quality, viewSize: () => viewSize(), random })
    this.profile = input.quality
    const { mediaSource } = input
    this.choice = mediaSource === undefined ? findMediaSource() : mediaSource
    this.screen = new ViewScreen({
      video: input.video,
      choice: this.choice,
      now: this.now,
      events: {
        shown: (feed) => this.onShown(feed),
        stalled: (feed, standing) => this.still.stands(feed, standing),
        failed: (detail, codec) => this.faults.broken(detail, codec),
        played: (codec) => this.answers.played(codec),
      },
      isOwn: (part) => this.time.isOwn(part),
      drawn: (picture, isOfCamera) => {
        if (!this.clips.drawn(picture) && isOfCamera) this.time.drawn(picture)
      },
    })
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
    this.faults = this.faultsOfView()
    this.time = new ViewTimeline({
      start: start.kind === 'clip' ? { kind: 'live' } : start,
      sink: () => this.screen.sink,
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
      ...(input.makeSoundContext === undefined ? {} : { makeContext: input.makeSoundContext }),
      pictureNow: () => this.screen.sink?.moment ?? null,
      holdPicture: (ms) => this.screen.sink?.waitsForSound(ms),
      lineDelay: () => this.screen.sink?.lineDelay ?? null,
      arrivesLate: () => this.apart.lateSeen(),
      changed: () => {
        this.apart.fit()
        this.fitsSound()
      },
      tell: (news) => input.events.sound(news),
      sinceStart: () => this.since(),
      isServed: () => this.hubServes('sound'),
      now: this.now,
      ...(input.random === undefined ? {} : { random: input.random }),
    })
    this.voice = new ViewTalk({
      camera: input.camera,
      options: input.talk,
      isServed: () => this.hubServes('talk'),
      stream: () => this.apart.talkStream ?? this.main,
      isLive: () => this.time.isLive && !this.clips.isShown,
      isClip: () => this.clips.isShown,
      now: this.now,
      tell: (news) => {
        input.events.talk(news)
        if (!this.voice.isOn) this.apart.talkEnded()
      },
    })
    this.apart = new SoundApart({
      link: input.link.sound,
      camera: input.camera,
      sound: this.sound,
      talks: this.voice.isAsked,
      pictures: () => this.liveClocks(),
      pictureAt: () => this.main?.pictureArrivedAt ?? null,
      isLive: () => this.showsCameraLive(),
      profile: () => this.soundProfile(),
      isTalking: () => this.voice.isOn,
      changed: () => {
        this.fitsSound()
        this.voice.fits()
      },
      talk: (stream, word) => this.voice.heard(stream, word),
      now: this.now,
    })
    this.clips = this.clipsOfView()
    if (start.kind === 'clip') this.clips.startsWith(start)
    this.climb = new Climbing({
      input,
      main: () => this.main,
      next: () => (this.beside.now?.cause === 'climb' ? this.beside.now.stream : null),
      mayClimb: () => this.time.isLive && this.wanted.quality === 'auto',
      isLive: () => this.time.isLive,
      isOver: () => this.isOver,
      isAway: (later) => this.plan.isAway(later),
      goesTo: (profile) => this.beside.change(profile, 'climb'),
      staysOnMain: () => {
        this.beside.close()
        this.beside.keepShowing()
      },
      since: this.since,
      now: this.now,
    })
    this.choosing = new Choosing({
      wanted: this.wanted,
      plan: this.plan,
      main: () => this.main,
      profile: () => this.profile,
      hasNext: () => this.beside.now !== null,
      isLive: () => this.time.isLive,
      isOver: () => this.isOver,
      goesTo: (quality) => this.beside.change(quality, 'quality'),
    })
    this.beside = new StreamBeside({
      link: input.link,
      plan: this.plan,
      wanted: this.wanted,
      wake: this.wake,
      climb: () => this.climb,
      choosing: () => this.choosing,
      main: () => this.main,
      activeFeed: () => this.screen.sink?.activeFeed,
      isLive: () => this.time.isLive,
      isOver: () => this.isOver,
      attempt: () => this.attempt,
      asksFor: (profile) => {
        this.profile = profile
      },
      streamOf: (connection, profile) => this.streamOf(connection, profile),
      attach: () => void this.attach(),
      failed: (failure) => this.failed(failure),
      trouble: (trouble) => input.events.trouble(trouble),
    })
    this.still = new StandStill({
      plan: this.plan,
      isOver: () => this.isOver,
      clip: () => this.clips.current,
      main: () => this.main,
      next: () => this.beside.now,
      time: this.time,
      climb: this.climb,
      excuse: () => this.screen.sink?.excuseStall(),
      stepsBack: () => this.beside.change(START_PROFILE, 'step-back'),
      isFrozen: () => this.failed({ reason: 'frozen', detail: null, leastMs: 0 }),
    })
    this.stopMoving = input.link.onMoved(() => this.beside.change(this.profile, 'new-address'))
  }

  start(): void {
    this.input.events.state({ state: 'connecting', waitingFor: null })
    if (this.isOver) return
    if (this.choice === null) {
      return this.clips.cannotStart('no-media-source') ? undefined : this.leave('no-media-source')
    }
    this.hasStarted = true
    this.log.begins(this.choice.api)
    this.screen.make()
    this.trouble.begins()
    if (this.input.isAsked !== false) this.wake.asked()
    this.sound.begin()
    this.voice.begin()
    this.apart.begin()
    if (this.clips.starts(this.input.isAsked !== false)) return
    void this.attach(true)
  }

  /** Each stream of the view asks the hub for its sound, or not any more. */
  private fitsSound(): void {
    this.main?.fitsSound()
    this.beside.now?.stream.fitsSound()
    this.clips.current?.stream?.fitsSound()
  }

  private showsCameraLive(): boolean {
    const isRunning = this.hasStarted && !this.isOver && !this.hasEnded
    return isRunning && this.main !== null && this.time.isLive && !this.clips.isShown
  }

  /** Of the streams that show the camera live, the one on the screen first. */
  private liveClocks(): readonly LiveClock[] {
    const streams = [this.main, this.beside.now?.stream ?? null]
    return streams.flatMap((stream) => (stream?.liveClock == null ? [] : [stream.liveClock]))
  }

  /** The stream of the camera that is shown, by the name the hub serves it under. */
  private soundProfile(): MediaQuality {
    const served = MediaQualitySchema.safeParse(this.main?.picture?.served)
    return served.success ? served.data : (this.main?.liveProfile ?? this.profile)
  }

  private faultsOfView(): StreamFaults {
    const { answers, wake, unknown, trouble, input } = this
    return new StreamFaults({
      ...{ answers, wake, unknown },
      beside: () => this.beside,
      clips: () => this.clips,
      main: () => this.main,
      isHidden: () => this.plan.isHidden,
      attempt: () => this.attempt,
      closeMain: () => this.closeMain(),
      closeStreams: () => this.closeStreams(),
      drops: () => {
        input.events.blanked()
        this.screen.drop()
      },
      failed: (failure, of) => this.failed(failure, of),
      denied: (reason) => this.denied(reason),
      removesPicture: () => this.removesPicture(),
      ends: (reason, isFinal) => this.ends(reason, isFinal),
      leaves: (reason, detail) => this.leave(reason, detail),
      isInterrupted: () => this.climb.isInterrupted(),
      excused: () => trouble.excused(),
      isWaking: () => input.events.state({ state: 'connecting', waitingFor: 'waking' }),
      attach: () => void this.attach(),
      tryAgainIn: (ms) => this.tryAgainIn(ms),
    })
  }

  private clipsOfView(): ClipsOfView {
    const { input, log } = this
    const { link, camera, events } = input
    return new ClipsOfView({
      timeline: this.time,
      tellTimeline: (news) => events.timeline(news),
      isLive: () => this.time.isLive,
      isRunning: () => this.hasStarted && !this.isOver,
      leavesCamera: () => this.leavesCamera(),
      comesBack: () => {
        this.time.comesBack()
        this.trouble.begins()
      },
      waitsForCamera: () => {
        events.state({ state: 'connecting', waitingFor: null })
        this.voice.fits()
      },
      opensLive: () => {
        this.wake.asked()
        this.attachUnlessAway()
      },
      host: {
        ...{ link, camera, log, events, now: this.now },
        ...{ answers: this.answers, sound: this.sound },
        nextFrame: input.nextFrame ?? nextFrame,
        makeSink: () => this.screen.make(),
        sink: () => this.screen.sink,
        quality: () => this.wanted.quality,
        isHidden: () => this.plan.isHidden,
        isServed: (feature) => this.hubServes(feature),
        shown: (stream) => this.isDrawn(stream),
        leaves: (limit) => this.leave(limit),
        removesPicture: () => this.removesPicture(),
      },
    })
  }

  /** The same for the life of the session. Any of it may be asked at any time. */
  get timeline(): TimelineCommands {
    return this.clips.timeline
  }

  /** The same for the life of the session. `open` shows a clip that a provider keeps, for a press. */
  get clip(): ClipCommands {
    return this.clips
  }

  /** The hub was asked for a clip: a page that makes this view anew does not ask for it again. */
  get hasAskedForClip(): boolean {
    return this.clips.hasAskedHub
  }

  /** The same for the life of the session. `start` belongs into the touch of the person. */
  get talk(): TalkCommands {
    return this.voice
  }

  private hubServes(feature: MediaFeature): boolean | null {
    const { hubWord } = this.input.link
    return hubWord?.features.includes(feature) ?? null
  }

  /** When the camera took the picture that is on the screen, epoch ms. `null` also in a clip. */
  get shownCapturedAtMs(): number | null {
    return this.clips.isShown ? null : this.screen.shownCapturedAtMs
  }

  /** Of the picture that is on the screen, as the codec string of the camera. */
  get shownCodec(): string | null {
    const shown = this.clips.current?.stream ?? this.main
    return shown?.isShown === true ? shown.codec : null
  }

  /** What is known of the opening so far; whole from `drawn` on. */
  get opening(): OpeningReport {
    return this.log.with(this.clips.current?.stream ?? this.main)
  }

  /** A person chose a quality: another one, or again the one that was refused. */
  setQuality(quality: MediaQuality): void {
    if (this.isOver || (quality === this.wanted.quality && !this.choosing.isMissing)) return
    this.wanted.chosen(quality)
    this.climb.startsOver()
    // It was for the quality before.
    if (this.main !== null) this.plan.stopAsking()
    if (!this.time.isLive && this.main?.isOpened === true) {
      this.profile = quality
      // The hub takes none on its way to the live picture: it is asked for when that is there.
      return this.time.isRecorded ? this.wanted.fitsRecording(this.main, quality) : undefined
    }
    // Also in a clip, which plays in the one it was opened with: this is for the camera, after it.
    if (this.main?.isShown !== true) {
      this.profile = quality
      this.wake.asked()
      if (this.main !== null || this.hasEnded) void this.attach()
      return
    }
    if (quality !== 'auto' || decidesItself(this.main.connection)) {
      this.wake.asked()
      this.wanted.leastMs = 0
      return this.choosing.asks()
    }
    // What is shown stays until the link was measured.
    void this.climb.tries(this.main)
  }

  /**
   * The one switch for the sound of the view; it starts muted. Call it again, best from a touch, when
   * the browser blocked it. The picture's own element always stays muted.
   */
  setMuted(isMuted: boolean): void {
    this.sound.setMuted(isMuted)
  }

  /** Whether a track of the sound would have something in it. Read it again when `onSound` is told. */
  get soundTrackOutlook(): SoundTrackOutlook {
    return this.sound.loans.outlook
  }

  /**
   * The sound as a track, for who records the picture: also while the view is muted, and what a person
   * hears stays as it is. Best called in a touch. It is one track until it is given back, silent wherever
   * there is no sound; each who asks has their own. Closing the view ends it.
   */
  askForSoundTrack(tell: OnSoundTrack): LentSound | SoundNotLent {
    return this.sound.loans.ask(tell)
  }

  /** The view is drawn in another size. */
  resized(): void {
    this.choosing.resized()
  }

  /** @param isAsked by a person. Else the app came back, or its network: no camera is woken for that. */
  reconnect(isAsked = true): void {
    if (this.isOver) return
    // It would be opened again, and its camera woken: a page does that by name, with `clip.open`.
    if (this.clips.isShown) return this.input.link.tryNow()
    if (isAsked) this.wake.asked()
    this.unknown.startOver()
    this.screen.sink?.excuseStall()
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

  /** Nobody is at the page, though its picture may be watched outside of it: the microphone goes. */
  pageHidden(): void {
    this.voice.hidden()
  }

  hidden(): void {
    this.plan.isHidden = true
    this.voice.hidden()
    this.wake.lapse()
    this.trouble.excused()
  }

  visible(): void {
    const wasHidden = this.plan.isHidden
    this.plan.isHidden = false
    if (this.isOver) return
    this.screen.sink?.resume()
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
    this.screen.drop()
  }

  private stop(): void {
    this.isOver = true
    this.attempt += 1
    // First: it says why it ends, and gives the microphone back.
    this.voice.close()
    this.apart.close()
    this.clips.close()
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
    this.beside.close()
    this.closeMain()
  }

  private closeMain(): void {
    const { main } = this
    this.main = null
    // First: the page may go to another moment when it hears of its talk, and not on this stream.
    this.time.lost()
    this.voice.fits()
    this.apart.fit()
    main?.close()
  }

  private shows(stream: ViewStream | null): void {
    this.main = stream
    this.voice.fits()
    this.apart.fit()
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
    const { attempt } = this
    this.plan.stopAsking()
    this.closeStreams()
    // Whatever the page hears here, it may have gone on to something else.
    if (attempt !== this.attempt) return
    this.climb.isInterrupted()
    // A page in the background is slow and sees nothing: it tries again when it is back.
    if (this.plan.isAway('the picture')) return
    const againInMs = of === 'link' ? this.input.link.pauseMs : this.trouble.pauseAfter(failure)
    this.input.events.trouble(this.trouble.failed(failure, againInMs))
    if (attempt !== this.attempt) return
    this.input.events.state(this.trouble.message ?? { state: 'connecting', waitingFor: null })
    if (attempt !== this.attempt) return
    if (of === 'link') return void this.attach()
    this.tryAgainIn(againInMs)
  }

  /** The right is gone, or never was: the picture goes with it. */
  private denied(reason: string): void {
    if (this.removesPicture()) this.ends(reason, true)
  }

  /** @returns `false`: the page heard it, and went on to something else. */
  private removesPicture(): boolean {
    const { attempt } = this
    this.plan.stopAsking()
    this.closeStreams()
    this.climb.isInterrupted()
    this.sound.silence()
    this.screen.drop()
    this.input.events.denied()
    return attempt === this.attempt
  }

  /** Over until a person asks. */
  private ends(reason: string, isFinal: boolean): void {
    const { attempt } = this
    this.hasEnded = true
    this.trouble.excused()
    this.apart.fit()
    this.sound.silence()
    if (attempt === this.attempt) this.time.cannotOpen(reason)
    if (attempt === this.attempt) this.input.events.state({ state: 'error', reason, isFinal })
  }

  // ── The way between the live picture and a recording ──────────────────────

  /** Another stream, from where the timeline is. */
  private reopens(): void {
    if (this.isOver || !this.hasStarted) return
    if (this.hasEnded) this.input.events.state({ state: 'connecting', waitingFor: null })
    this.attachUnlessAway()
  }

  /** Of the camera nothing is shown, asked for or tried again while a clip is. */
  private leavesCamera(): void {
    this.attempt += 1
    this.attaching?.abort()
    this.plan.stopAsking()
    this.plan.takeLater()
    this.unknown.leaves()
    this.trouble.excused()
    this.closeStreams()
    this.climb.isInterrupted()
    this.hasEnded = false
  }

  private leavesLive(): void {
    this.voice.fits()
    this.apart.fit()
    const { main } = this
    if (main === null) return
    this.plan.stopAsking()
    this.beside.close()
    this.climb.isInterrupted()
    // The stream that is given up had taken the screen: the one before it cannot have it back.
    if ((this.screen.sink?.activeFeed ?? 0) > main.feed.id) this.time.lost()
  }

  private isLiveAgain(): void {
    const { main } = this
    if (main?.isShown !== true) return
    this.wake.satisfied()
    this.voice.fits()
    this.apart.fit()
    const isLost = this.wanted.isLostOn(main, this.profile)
    if (isLost) this.profile = main.profile
    this.climb.from(main)
    if (isLost) this.choosing.asks()
    else this.choosing.asksLater()
    this.choosing.fitsView()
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
    // However it came to this: under a clip no camera is opened, nor for a page that is gone.
    if (this.isOver || this.clips.isShown) return
    this.attempt += 1
    this.hasEnded = false
    const { attempt } = this
    this.plan.stopAsking()
    this.closeStreams()
    if (attempt !== this.attempt) return
    this.unknown.leaves()
    this.attaching?.abort()
    this.attaching = new AbortController()
    const { signal } = this.attaching
    const taken = await this.input.link.acquire({ signal, atOnce })
    if (attempt !== this.attempt || this.isOver) return
    if (!taken.ok) return this.faults.notConnected(taken)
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
    this.shows(stream)
    this.time.opensOn(stream)
    stream.open()
  }

  private streamOf(connection: MediaConnection, asked: MediaQuality): ViewStream | null {
    const { answers, now, input } = this
    const profile = this.wanted.askedOn(connection, asked)
    const sink = this.screen.make()
    if (sink === null) return null
    const stream: ViewStream = new ViewStream({
      connection,
      sink,
      answers,
      sound: this.apart.ofPictures,
      talk: this.voice.isAsked && connection.features.includes('talk'),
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
          this.voice.fits()
        },
        waiting: (waitedFor) => this.onWaiting(stream, waitedFor),
        served: (picture) => {
          this.onServed(stream, picture)
          this.apart.fit()
        },
        sound: () => {
          if (stream === this.main) this.sound.hubSaid(stream.soundWord)
        },
        talk: (word) => this.voice.heard(stream, word),
        shown: () => undefined,
        attached: ({ source }) => {
          if (stream === this.main) this.log.attached(source)
        },
        failed: (failure) => this.faults.streamFailed(stream, failure),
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
    const next = this.beside.now
    // The hub has nothing better: do not carry the same pictures twice.
    if (next?.cause !== 'climb' || picture.reduced !== null) return
    if (picture.served !== shown?.served || picture.codecPath !== shown?.codecPath) return
    this.climb.over('held', 'nothing-better')
  }

  private onShown(feed: number): void {
    const { main, clips } = this
    if (clips.current !== null) return clips.current.shown(feed)
    const next = this.beside.now
    if (next?.stream.feed.id === feed) return this.changed(next.stream, next.cause)
    if (main?.feed.id !== feed) return
    main.nowShown()
    this.isShowing()
    this.isDrawn(main)
    this.isLiveAgain()
  }

  private isDrawn(stream: ViewStream): void {
    this.input.events.state({ state: 'playing' })
    const report = this.log.drawn(stream)
    if (report !== null) this.input.events.drawn(report)
  }

  private isShowing(): void {
    this.trouble.shown()
    this.wake.satisfied()
  }

  /** The other stream is on the screen: the one before it goes at once. */
  private changed(stream: ViewStream, cause: ChangeCause): void {
    const { attempt } = this
    this.beside.takesOver()
    this.closeMain()
    // The page heard that its talk is over, and may have closed the view or begun it anew.
    if (attempt !== this.attempt) return stream.close()
    this.shows(stream)
    if (attempt !== this.attempt) return
    this.time.goesOnWith(stream)
    this.profile = stream.profile
    stream.nowShown()
    this.isShowing()
    if (stream.picture !== null) this.input.events.served(stream.picture)
    this.sound.hubSaid(stream.soundWord)
    if (cause !== 'climb') {
      this.climb.from(stream)
      return this.choosing.fitsView()
    }
    this.climb.over(stream.profile === START_PROFILE ? 'down' : 'up', null, stream)
  }
}
