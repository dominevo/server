/**
 * The sound of a live camera and the talk through it, without its picture: for a page beside a picture
 * that something else draws. It has a stream of its own on the connection of the page (`open` with
 * `pictures: false`), and gets it back as a view does when the stream or the connection lets it down.
 * Where the page has a connection for sound alone, and somebody listens, the stream is on that one:
 * it moves there, and back, by opening the new stream before it closes the old one. Muted for as long
 * as an unused connection lasts, it moves back and lets that one go.
 *
 * The sound comes out of an element of this page, so the browser's echo cancelling hears it as it hears
 * the sound of a view. `sounding` tells the moment it really does: who plays the same camera elsewhere
 * silences that then, and lets it be heard again when told `false`.
 */
import type { MediaQuality } from '@dominevo/types/media-protocol'
import {
  type HubLink,
  type MediaConnection,
  SOUND_IDLE_CLOSE_MS,
  type SoundHold,
} from '../connection'
import { findMediaSource, type MediaSourceChoice, type PicturePart, SoundClock } from '../sink'
import { type TalkCommands, type TalkNews, type TalkOptions, ViewTalk } from '../talk'
import { afterRefusal } from './after-refusal'
import { Appointments } from './appointments'
import { type Failure, failureOf, isDenied, isQuietEnd } from './reasons'
import { asksForSignOfLife, signOfLifeWithin } from './sign-of-life'
import type { SoundNews } from './sound-news'
import { SoundStream } from './sound-stream'
import { type Trouble, TroubleLog, type TryingAgain } from './trouble-log'
import { UnknownCamera } from './unknown-camera'
import { ViewSound } from './view-sound'
import type { Refusal, StreamFailure, WaitingFor } from './view-stream'
import { WakePass } from './wake-pass'

/** The hub has no stream without pictures: `welcome` does not name `sound-only`. */
export const SOUND_ONLY_UNSERVED = 'sound-only-unserved'

export type SoundSessionState =
  | { readonly state: 'connecting'; readonly waitingFor: WaitingFor | null }
  /** The hub opened the stream. `talk`: this person may talk through this camera. */
  | { readonly state: 'open'; readonly audio: boolean; readonly talk: boolean }
  /** No stream, and the session goes on trying by itself. Said again after each attempt. */
  | TryingAgain
  /** Nothing is tried any more until `reconnect`. */
  | {
      readonly state: 'error'
      /** The hub's own word, or `sound-only-unserved`. */
      readonly reason: string
      /** Another attempt would end the same. */
      readonly isFinal: boolean
    }

export interface SoundSessionEvents {
  state(state: SoundSessionState): void
  /**
   * `true` at the moment the first sound comes out of the element, which is later than its arrival;
   * `false` when none comes out any more, for whatever reason. It starts `false`, and each change is
   * told once.
   */
  sounding(isSounding: boolean): void
  /** Each time the sound changes: whether it is heard, and why not. `no-stream` for `no-picture`. */
  sound(news: SoundNews): void
  /** Whether a press would talk, and what became of the last one. Only with `talk` in the input. */
  talk(news: TalkNews): void
  /** One failure, and when the next attempt is made. */
  trouble(trouble: Trouble): void
}

export interface SoundSessionInput {
  readonly link: HubLink
  readonly camera: number
  /**
   * The stream of the camera the sound is taken from. Default: `low`. Naming the one that is shown
   * beside it keeps the hub from dialling a second stream of the camera.
   */
  readonly quality?: MediaQuality
  /** Default: `true`. Later it is `setMuted`. */
  readonly isMuted?: boolean
  /** Given: the camera can be talked through, with `SoundSession.talk`. */
  readonly talk?: TalkOptions
  /** `false`: the session opens by itself, and wakes no camera. */
  readonly isAsked?: boolean
  /** What the sound comes out of. Default: an element of its own, in no page. */
  readonly makeAudioElement?: () => HTMLAudioElement
  /** `null`: this browser has no media source. It talks, and plays no sound. */
  readonly mediaSource?: MediaSourceChoice | null
  readonly events: SoundSessionEvents
  readonly now?: () => number
  /** Of the pauses between attempts, 0 to 1. */
  readonly random?: () => number
}

const CONNECTING: SoundSessionState = { state: 'connecting', waitingFor: null }
/** What says something of the connection a stream was on, and nothing of its camera. */
const isOfConnection = (failure: StreamFailure): boolean =>
  failure.kind === 'lost' ||
  failure.kind === 'late' ||
  (failure.kind === 'refused' && failure.refusal.reason === 'busy')

interface Move {
  readonly toOwn: boolean
  stream: SoundStream | null
  readonly stop: AbortController
}

/** No codec is asked about for such a stream. */
const NO_DECODER = { forgive: (): boolean => false }

export class SoundSession {
  private readonly now: () => number
  private readonly startedAt: number
  private readonly choice: MediaSourceChoice | null
  private readonly plan = new Appointments()
  private readonly trouble: TroubleLog
  private readonly wake: WakePass
  private readonly clock: SoundClock
  private readonly sound: ViewSound
  private readonly voice: ViewTalk
  private readonly unknown: UnknownCamera
  private readonly stopMoving: () => void
  private readonly stopRouting: () => void
  /** Of the page's connection for sound, while this session has its stream there. */
  private hold: SoundHold | null = null
  private own: MediaConnection | null = null
  /** The hub refused this camera there: not again before the page moves or a person asks. */
  private isOwnOut = false
  /** Runs while the session is muted. */
  private muteTimer: ReturnType<typeof setTimeout> | null = null
  /** Muted for so long that it needs no connection of its own. */
  private hasIdled = false
  private stream: SoundStream | null = null
  /** The stream is being moved to the other connection; its new one, once there is a connection. */
  private move: Move | null = null
  private attempt = 0
  /** Ends the wait for the connection of an attempt that is over. */
  private attaching: AbortController | null = null
  private sounds = false
  private wantsSound: boolean
  /** As the sound itself said it. */
  private lastNews: SoundNews | null = null
  private hasStarted = false
  private isOver = false

  constructor(private readonly input: SoundSessionInput) {
    this.now = input.now ?? ((): number => performance.now())
    this.startedAt = this.now()
    this.wantsSound = input.isMuted === false
    const { mediaSource } = input
    this.choice = mediaSource === undefined ? findMediaSource() : mediaSource
    this.trouble = new TroubleLog(this.now, (state) => this.tell(state), input.random)
    this.wake = new WakePass(this.now)
    this.unknown = new UnknownCamera({
      link: input.link,
      now: this.now,
      asksNow: () => {
        input.events.state(CONNECTING)
        this.attachUnlessAway()
      },
      attaches: () => this.attachUnlessAway(),
      ends: () => this.ends('not-found', false),
      later: (failure, run) => this.plan.askAgainIn(this.trouble.pauseAfter(failure), run),
    })
    this.clock = new SoundClock(this.now)
    this.sound = new ViewSound({
      choice: this.choice,
      isMuted: this.choice === null || input.isMuted !== false,
      makeElement: input.makeAudioElement ?? ((): HTMLAudioElement => new Audio()),
      pictureNow: () => this.clock.moment,
      holdPicture: (ms) => this.clock.hold(ms),
      changed: () => this.stream?.fitsSound(),
      tell: (news) => this.tellSound(news),
      sinceStart: () => Math.round(this.now() - this.startedAt),
      isServed: () => this.hubServes('sound'),
      now: this.now,
      ...(input.random === undefined ? {} : { random: input.random }),
    })
    this.voice = new ViewTalk({
      camera: input.camera,
      options: input.talk,
      isServed: () => this.hubServes('talk'),
      stream: () => this.stream,
      isLive: () => true,
      isClip: () => false,
      now: this.now,
      tell: (news) => {
        input.events.talk(news)
        // A talk kept the stream where it was.
        if (!this.voice.isOn) this.fitsRoute()
      },
    })
    this.stopMoving = input.link.onMoved(() => {
      this.isOwnOut = false
      if (this.hasStarted && !this.isOver) this.attachUnlessAway()
    })
    this.stopRouting = input.link.sound.onChanged(() => this.fitsRoute())
  }

  start(): void {
    if (this.isOver || this.hasStarted) return
    this.hasStarted = true
    this.input.events.state(CONNECTING)
    // The page may have closed it as it heard that.
    if (this.isOver) return
    this.trouble.begins()
    if (this.input.isAsked !== false) this.wake.asked()
    this.sound.begin()
    this.voice.begin()
    void this.attach(true)
  }

  /** The same for the life of the session. `start` belongs into the touch of the person. */
  get talk(): TalkCommands {
    return this.voice
  }

  /** Sound comes out of the element now. */
  get isSounding(): boolean {
    return this.sounds
  }

  /**
   * The one switch for the sound; it starts muted. While it is muted the hub sends none. Call it again,
   * best from a touch, when the browser blocked it.
   */
  setMuted(isMuted: boolean): void {
    this.wantsSound = !isMuted
    if (this.choice === null) {
      if (this.lastNews !== null && !this.isOver) this.tellSound(this.lastNews)
      return
    }
    this.sound.setMuted(isMuted)
    this.timesMute(isMuted)
    this.fitsRoute()
  }

  /** @param isAsked by a person. Else the app came back, or its network: no camera is woken for that. */
  reconnect(isAsked = true): void {
    if (this.isOver || !this.hasStarted) return
    if (isAsked) this.wake.asked()
    this.isOwnOut = false
    this.unknown.startOver()
    this.trouble.begins()
    this.trouble.startOver()
    this.input.link.tryNow()
    this.input.events.state(CONNECTING)
    void this.attach()
  }

  /** The network is back: what waits for its next attempt does not wait any longer. */
  tryNow(): void {
    if (this.isOver) return
    this.trouble.startOver()
    this.input.link.tryNow()
    if (this.plan.isAsking && this.stream === null) void this.attach()
  }

  /** Nobody is at the page: the microphone goes, and nothing is opened until it is back. */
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
    if (wasHidden) this.isOwnOut = false
    this.sound.tryNow()
    if (this.plan.takeLater() !== null) {
      this.trouble.startOver()
      this.input.link.tryNow()
      return void this.attach()
    }
    if (!wasHidden) return
    this.tryNow()
    // A mute that grew long while the page was away moved nothing then.
    this.fitsRoute()
  }

  close(): void {
    if (this.isOver) return
    this.isOver = true
    this.attempt += 1
    // First: it says why it ends, and gives the microphone back.
    this.voice.close()
    this.sound.close()
    this.stopMoving()
    this.stopRouting()
    this.plan.close()
    this.timesMute(false)
    this.attaching?.abort()
    this.dropsMove()
    this.unknown.close()
    this.trouble.close()
    this.closeStream()
    this.releases()
  }

  /** Somebody listens here, and the page has, or may have, a connection for sound alone. */
  private get wantsOwn(): boolean {
    const isListening = this.wantsSound && this.choice !== null
    return isListening && !this.isOwnOut && this.input.link.sound.isWanted
  }

  private timesMute(isMuted: boolean): void {
    if (!isMuted) {
      if (this.muteTimer !== null) clearTimeout(this.muteTimer)
      this.muteTimer = null
      this.hasIdled = false
      return
    }
    if (this.isOver || this.muteTimer !== null || this.hasIdled) return
    this.muteTimer = setTimeout(() => {
      this.muteTimer = null
      this.hasIdled = true
      // A page that is away opens nothing; its connections are closed with it.
      if (!this.plan.isHidden) this.fitsRoute()
    }, SOUND_IDLE_CLOSE_MS)
  }

  /**
   * The stream is on the other connection than it belongs on: it moves, unless one talks. Once on the
   * connection for sound it stays while the page has that one, and through a mute that is short.
   */
  private fitsRoute(): void {
    const { stream } = this
    if (!this.hasStarted || this.isOver || stream === null || !stream.isOpened) return
    if (this.voice.isOn || this.move !== null) return
    const isOnOwn = this.own !== null && stream.connection === this.own
    const staysOnOwn = this.input.link.sound.isWanted && !this.hasIdled
    const belongsOnOwn = isOnOwn ? staysOnOwn : this.wantsOwn
    if (isOnOwn !== belongsOnOwn) void this.moves(belongsOnOwn)
  }

  /** The new stream is opened beside the old one, which plays until the new one is there. */
  private async moves(toOwn: boolean): Promise<void> {
    const move: Move = { toOwn, stream: null, stop: new AbortController() }
    this.move = move
    const { link } = this.input
    const { signal } = move.stop
    let connection: MediaConnection | null = null
    if (toOwn) {
      this.hold ??= link.sound.hold()
      connection = await this.hold.acquire(signal)
      if (connection !== null) this.probes(connection)
    } else {
      const taken = await link.acquire({ signal })
      connection =
        taken.ok && taken.connection.features.includes('sound-only') ? taken.connection : null
    }
    if (this.move !== move) return
    if (connection === null || this.voice.isOn) return this.dropsMove()
    const stream = this.streamOn(connection, true)
    move.stream = stream
    stream.open()
  }

  /** The stream of a move is there: the session is on it from here, and the old one goes. */
  private arrived(move: Move, stream: SoundStream): void {
    // Somebody began to talk on the old one: it stays.
    if (this.voice.isOn) return this.dropsMove()
    const old = this.stream
    this.move = null
    this.stream = stream
    if (move.toOwn) this.own = stream.connection
    this.clock.follows(stream.part)
    this.opened(stream)
    old?.close()
    if (!move.toOwn) this.releases()
  }

  /** The move comes to nothing, and the stream stays where it is. */
  private dropsMove(failure: StreamFailure | null = null): void {
    const { move } = this
    if (move === null) return
    this.move = null
    move.stop.abort()
    const { stream } = move
    stream?.close()
    if (!move.toOwn) return
    if (stream !== null && failure !== null) this.leavesOwn(stream.connection, failure)
    this.releases()
  }

  /**
   * A stream on the connection for sound failed. Only an end of the connection is said to its link;
   * else this session stays off it, and one that did not answer is asked whether it lives.
   */
  private leavesOwn(connection: MediaConnection, failure: StreamFailure): void {
    if (failure.kind === 'lost') return this.hold?.lost(connection)
    this.isOwnOut = true
    if (failure.kind === 'late') this.hold?.probe(connection)
  }

  /** As the connection of the page at a tap: one that does not answer is given up. */
  private probes(connection: MediaConnection): void {
    this.hold?.probe(connection, signOfLifeWithin(connection.roundTripMs))
  }

  private releases(): void {
    this.hold?.release(this.hasIdled)
    this.hold = null
    this.own = null
  }

  /** The connection for sound, when this session belongs on it and the hub gives one. */
  private async ownConnection(signal: AbortSignal): Promise<MediaConnection | null> {
    if (!this.wantsOwn) {
      this.releases()
      return null
    }
    this.hold ??= this.input.link.sound.hold()
    this.own = await this.hold.acquire(signal)
    if (this.own !== null) this.probes(this.own)
    return this.own
  }

  private hubServes(feature: 'sound' | 'talk'): boolean | null {
    return this.input.link.hubWord?.features.includes(feature) ?? null
  }

  private tellSound(news: SoundNews): void {
    this.lastNews = news
    this.soundsNow(news.state === 'heard')
    const { state, reason } = news
    // Nothing can play it here: it is not asked of the hub, and the page hears why.
    if (this.choice === null && this.wantsSound && state === 'muted') {
      return this.input.events.sound({ ...news, state: 'silent', reason: 'no-media-source' })
    }
    this.input.events.sound(reason === 'no-picture' ? { ...news, reason: 'no-stream' } : news)
  }

  private soundsNow(sounds: boolean): void {
    if (sounds === this.sounds) return
    this.sounds = sounds
    this.input.events.sounding(sounds)
  }

  private tell(state: TryingAgain): void {
    if (!this.plan.isHidden && !this.isOver) this.input.events.state(state)
  }

  private closeStream(): void {
    const { stream } = this
    this.stream = null
    // First: the page may do something else when it hears of its talk, and not on this stream.
    this.voice.fits()
    stream?.close()
  }

  private attachUnlessAway(): void {
    if (!this.plan.isAway('the picture')) void this.attach()
  }

  /** The stream of the session, new. */
  private async attach(atOnce = false): Promise<void> {
    if (this.isOver) return
    this.attempt += 1
    const { attempt } = this
    this.plan.stopAsking()
    this.dropsMove()
    this.closeStream()
    if (attempt !== this.attempt) return
    this.unknown.leaves()
    this.attaching?.abort()
    this.attaching = new AbortController()
    const { signal } = this.attaching
    const taken = await this.input.link.acquire({ signal, atOnce })
    if (attempt !== this.attempt || this.isOver) return
    if (!taken.ok) {
      if (taken.kind === 'cannot') return this.ends(taken.limit, true)
      if (taken.kind === 'forbidden') return this.ends('scope', true)
      return this.failed({ reason: taken.failure, detail: taken.detail, leastMs: 0 }, 'link')
    }
    if (this.plan.isAway('the picture')) return
    const { warm } = taken
    if (!taken.connection.features.includes('sound-only')) {
      return this.ends(SOUND_ONLY_UNSERVED, true)
    }
    if (warm) {
      const within = asksForSignOfLife(taken.connection, this.now)
      this.plan.after(
        within.ms,
        () => within.isMissing() && this.input.link.giveUp(taken.connection),
      )
    }
    const own = await this.ownConnection(signal)
    if (attempt !== this.attempt || this.isOver) return
    const stream = this.streamOn(own ?? taken.connection)
    this.stream = stream
    this.voice.fits()
    stream.open()
  }

  /** @param isTried beside the one the session has: the clock stays with that until it takes over. */
  private streamOn(connection: MediaConnection, isTried = false): SoundStream {
    const { clock } = this
    const tried = {
      begins: () => clock.another(),
      arrived: (part: PicturePart, timeMs: number) => clock.arrived(part, timeMs),
    }
    const stream: SoundStream = new SoundStream({
      connection,
      sound: this.sound,
      clock: isTried ? tried : clock,
      talk: this.voice.isAsked && connection.features.includes('talk'),
      camera: this.input.camera,
      profile: this.input.quality ?? 'low',
      intent: this.wake.intentOn(connection),
      now: this.now,
      events: {
        opened: () => {
          const { move } = this
          if (move !== null && stream === move.stream) this.arrived(move, stream)
          else this.opened(stream)
        },
        waiting: (waitedFor) => this.waits(stream, waitedFor),
        sound: () => {
          if (stream === this.stream) this.sound.hubSaid(stream.soundWord)
        },
        talk: (word) => this.voice.heard(stream, word),
        failed: (failure) => {
          if (stream === this.move?.stream) this.dropsMove(failure)
          else this.streamFailed(stream, failure)
        },
      },
    })
    return stream
  }

  private opened(stream: SoundStream): void {
    if (stream !== this.stream) return
    const { attempt } = this
    this.trouble.shown()
    this.wake.satisfied()
    this.sound.streams()
    this.voice.fits()
    if (attempt !== this.attempt) return
    const audio = stream.soundWord.isThere === true
    this.input.events.state({ state: 'open', audio, talk: stream.canTalk })
    // What changed while it opened decides where it belongs.
    if (attempt === this.attempt && stream === this.stream) this.fitsRoute()
  }

  private waits(stream: SoundStream, waitedFor: WaitingFor): void {
    if (waitedFor === 'waking') this.wake.waking()
    if (stream !== this.stream || stream.isOpened) return
    // A camera that sleeps is no failure, however long it takes.
    if (waitedFor === 'waking') this.trouble.excused()
    this.input.events.state({ state: 'connecting', waitingFor: waitedFor })
  }

  private streamFailed(stream: SoundStream, failure: StreamFailure): void {
    if (stream !== this.stream) return
    const { attempt } = this
    this.closeStream()
    if (attempt !== this.attempt) return
    const wasOnOwn = stream.connection === this.own
    // A stream that was being tried comes to nothing with the one it was to replace.
    this.dropsMove()
    if (wasOnOwn && isOfConnection(failure)) {
      this.leavesOwn(stream.connection, failure)
      this.releases()
      // The connection of the page carries it again, and nobody is told.
      if (!this.plan.isHidden) return void this.attach()
    }
    if (failure.kind === 'refused') return this.refused(stream, failure.refusal)
    if (failure.kind === 'late') {
      return this.failed({ reason: 'connection-lost', detail: failure.detail, leastMs: 0 })
    }
    if (failure.kind === 'ended') return this.failed(failureOf(failure))
    if (!isQuietEnd(failure.end) || this.plan.isHidden) {
      return this.failed(failureOf(failure), 'link')
    }
    void this.attach()
  }

  private refused(stream: SoundStream, refusal: Refusal): void {
    const { reason } = refusal
    // As a view: a camera the hub does not know may be known on another connection.
    if (reason === 'not-found') return this.unknown.said(stream.connection)
    if (isDenied(reason)) return this.ends(reason, true)
    const next = afterRefusal({ refusal, stream, answers: NO_DECODER, wake: this.wake })
    switch (next.does) {
      case 'fails':
        return this.failed(next.failure)
      case 'ends':
        return this.ends(reason, next.isFinal)
      case 'leaves':
        return this.ends(reason, true)
      case 'opens':
        this.trouble.excused()
        return void this.attach()
      case 'sleeps': {
        const { againInMs, isWaking } = next
        this.trouble.excused()
        if (againInMs === null) return this.ends(reason, false)
        if (isWaking) this.input.events.state({ state: 'connecting', waitingFor: 'waking' })
        return this.plan.askAgainIn(againInMs, () => this.attachUnlessAway())
      }
    }
  }

  /**
   * The session has no stream and gets it back here.
   * @param of whose pause comes before the next attempt: all on a page share the link's.
   */
  private failed(failure: Failure, of: 'session' | 'link' = 'session'): void {
    if (this.isOver) return
    const { attempt } = this
    this.plan.stopAsking()
    this.dropsMove()
    this.closeStream()
    if (attempt !== this.attempt) return
    // A page in the background tries again when it is back.
    if (this.plan.isAway('the picture')) return
    const againInMs = of === 'link' ? this.input.link.pauseMs : this.trouble.pauseAfter(failure)
    this.input.events.trouble(this.trouble.failed(failure, againInMs))
    if (attempt !== this.attempt) return
    this.input.events.state(this.trouble.message ?? CONNECTING)
    if (attempt !== this.attempt) return
    if (of === 'link') return void this.attach()
    this.plan.askAgainIn(againInMs, () => this.attachUnlessAway())
  }

  /** Over until a person asks. */
  private ends(reason: string, isFinal: boolean): void {
    const { attempt } = this
    this.trouble.excused()
    this.dropsMove()
    this.closeStream()
    this.releases()
    this.sound.silence()
    if (attempt === this.attempt) this.input.events.state({ state: 'error', reason, isFinal })
  }
}
