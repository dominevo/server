/**
 * One stream of a view, from the `open` to its last picture. It asks the decoder when the hub does
 * not know its answer, and tells its owner once how the opening ended. A recording is a command away on
 * the same stream: what the hub says to those goes to the timeline of the view, and fails nothing.
 */
import {
  type HubMessage,
  type MediaAutoState,
  type MediaHeader,
  type MediaQuality,
  type MediaRefusalWord,
  type MediaStart,
  type MediaViewSize,
  decodeAudioConfig,
  decodeVideoConfig,
} from '@dominevo/types/media-protocol'
import type {
  ConnectionEnd,
  MediaConnection,
  MediaStreamHandle,
  StreamCommand,
  StreamMessage,
} from '../connection'
import type { DecoderAnswers, LiveSink, PictureFeed, PicturePart } from '../sink'
import type { TalkSaid, TalkStream, TalkWord } from '../talk'
import { heardOf, type SoundWord } from './sound-news'
import type { ViewStart } from './timeline-news'
import type { ViewSound } from './view-sound'
import type { TimelineStream } from './timeline-input'
import type { ViewTimeline } from './view-timeline'

/** Sound plays at normal speed only. */
const SOUND_RATE = 1

export const PICTURE_MAX_MS = 5_000
/** From the moment the hub said why it takes long; the hub gives up first. */
export const WAITING_MAX_MS = 32_000
/** A clip: its camera may have to wake up and look for the file. The hub gives up after 45 s. */
export const CLIP_WAITING_MAX_MS = 50_000
/** The hub names one string at a time. */
const CODEC_QUESTIONS_MAX = 8

export type ServedPicture = Pick<
  Extract<HubMessage, { t: 'opened' }>,
  'served' | 'codecPath' | 'reduced'
> & {
  /** Where "Automatic" of the hub stands, and why. `null`: a fixed quality, or an older hub. */
  readonly auto: MediaAutoState | null
}
/** `recorded`: the camera has recordings that this person may see. */
export type OpenedPicture = ServedPicture &
  Pick<Extract<HubMessage, { t: 'opened' }>, 'profiles' | 'recorded'>
export type AttachCost = Omit<Extract<HubMessage, { t: 'attach' }>, 't' | 'stream'>
export type WaitingFor = 'waking' | 'converting'

export interface Refusal {
  readonly reason: MediaRefusalWord
  /** What it was about, when it was about a codec. */
  readonly codec: string | null
  readonly retryAfterS: number | null
}

/** How a stream ended that its owner did not close. */
export type StreamFailure =
  | { readonly kind: 'refused'; readonly refusal: Refusal }
  | { readonly kind: 'ended'; readonly reason: string }
  | { readonly kind: 'late'; readonly detail: string }
  | { readonly kind: 'lost'; readonly end: ConnectionEnd }

export interface ViewStreamEvents {
  opened(): void
  waiting(what: WaitingFor): void
  /** At the start, and each time the picture served changes. */
  served(picture: OpenedPicture): void
  /** The hub said something of the sound. */
  sound(): void
  /** ... or of the talk. */
  talk(word: TalkWord): void
  shown(): void
  attached(cost: AttachCost): void
  /** Of a clip: the first time after `opened`, and each time the hub knows more. */
  clipInfo?(info: ClipInfoSaid): void
  failed(failure: StreamFailure): void
}

export interface ViewStreamInput {
  readonly connection: MediaConnection
  readonly sink: LiveSink
  readonly answers: DecoderAnswers
  readonly sound: Pick<ViewSound, 'isAsked' | 'config' | 'frame'>
  /** The page can talk, and the hub is asked whether the camera can. */
  readonly talk: boolean
  readonly camera: number
  /** `auto`: only on a hub that decides. */
  readonly profile: MediaQuality
  /** For `auto`: how large the view is drawn. `null`: not laid out. */
  readonly view: MediaViewSize | null
  /** `play`: a person asked for it, a sleeping camera may be woken. */
  readonly intent: 'play' | 'glance'
  /** Of the view. The stream begins where it is. */
  readonly timeline: ViewTimeline
  readonly events: ViewStreamEvents
  readonly now: () => number
}

/** The clock of a live run: the moment of one of its times is `atMs + (time - ptsBase)`. */
export interface LiveClock {
  readonly part: PicturePart
  readonly atMs: number
  readonly ptsBase: number
  /**
   * Where the hub places sound on this run, as it said it, the oldest first. Empty: a hub that does
   * not say it.
   */
  readonly heard: readonly SoundPlace[]
}

/** What the hub hears at `atMs` on its clock has time `timeMs` on the run, from then on. */
export interface SoundPlace {
  readonly atMs: number
  readonly timeMs: number
}

/** So many places of sound are kept of a run: the hub moves it seldom. */
const PLACES_KEPT = 8

interface Run {
  readonly number: number
  readonly source: RunMessage['source']
  readonly atMs: number
  readonly rate: number
  readonly ptsBase: number
}

export class ViewStream implements TimelineStream, TalkStream {
  profile: MediaQuality
  readonly view: MediaViewSize | null
  readonly intent: ViewStreamInput['intent']
  start: ViewStart
  readonly feed: PictureFeed
  readonly connection: MediaConnection
  /** The first whole picture, by the clock of the view. */
  firstPictureAt: number | null = null
  openedAt: number | null = null
  codec: string | null = null
  picture: OpenedPicture | null = null
  /** What the hub said the picture waits for, as long as it does. */
  waitingFor: WaitingFor | null = null
  isShown = false
  /** The hub said that this person may talk through this camera. */
  canTalk = false
  soundWord: SoundWord = { isThere: null, isSent: null, reason: null }
  /** Of the live pictures the hub shows; those of a recording may have another one. */
  liveProfile: MediaQuality
  /** What the hub goes back to live with: it keeps also one that a recording did not have. */
  private askedProfile: MediaQuality
  /** By the number of each `goLive`. */
  private readonly liveAsks = new Map<number, MediaQuality>()
  /** What the hub was asked for last. */
  private isSoundAsked = false
  private profileBefore: MediaQuality
  private handle: MediaStreamHandle | null = null
  /** The one whose pictures are taken. */
  private run: Run | null = null
  /** Of the run: where the hub places sound on it. */
  private places: readonly SoundPlace[] = []
  private pictureAt: number | null = null
  /** `false`: the hub names none before its first pictures. */
  private hasRuns = false
  private questions = 0
  /** The hub takes one answer for each. */
  private readonly answered = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Closed, or failed. */
  isOver = false

  constructor(private readonly input: ViewStreamInput) {
    this.profile = input.profile
    this.profileBefore = input.profile
    this.liveProfile = input.profile
    this.askedProfile = input.profile
    this.view = input.view
    this.intent = input.intent
    this.connection = input.connection
    this.start = input.timeline.start
    this.feed = input.sink.feed()
  }

  get isOpened(): boolean {
    return this.openedAt !== null
  }

  get startsRecorded(): boolean {
    return this.start.kind !== 'live'
  }

  /** Of the live pictures it shows at their own speed. `null`: it shows none such now. */
  get liveClock(): LiveClock | null {
    const { run } = this
    if (run === null || run.source !== 'live' || run.rate !== SOUND_RATE) return null
    return { part: this.feed.part, atMs: run.atMs, ptsBase: run.ptsBase, heard: this.places }
  }

  /** When the newest picture of this stream arrived. `null`: none yet. */
  get pictureArrivedAt(): number | null {
    return this.pictureAt
  }

  open(): void {
    const { connection, sink, answers, camera, profile, intent, talk } = this.input
    this.start = this.input.timeline.start
    this.handle = connection.stream({
      bufferMs: () => sink.bufferMs,
      events: {
        message: (message) => this.told(message),
        media: (header, payload) => this.media(header, payload),
        lost: (end) => this.fail({ kind: 'lost', end }),
      },
    })
    if (this.handle === null) {
      // It ended a moment ago, or has no room for one more.
      if (!connection.isOpen) return this.fail({ kind: 'lost', end: 'link' })
      return this.fail({
        kind: 'refused',
        refusal: { reason: 'busy', codec: null, retryAfterS: null },
      })
    }
    this.wait(this.openingMaxMs, 'no answer')
    const start = wireStart(this.start, intent)
    const accept = this.start.kind === 'clip' ? answers.acceptOfClip : answers.accept
    const { view } = this
    this.isSoundAsked = this.input.sound.isAsked
    this.handle.send({
      t: 'open',
      camera,
      start,
      profile,
      accept,
      ...(profile === 'auto' && view !== null ? { view } : {}),
      audio: this.isSoundAsked,
      talk,
    })
  }

  get waitingBytes(): number {
    return this.handle?.waitingBytes ?? 0
  }

  talk(command: TalkSaid): void {
    if (!this.isOver) this.handle?.send(command)
  }

  voice(timeMs: number, payload: Uint8Array): number | null {
    return this.isOver ? null : (this.handle?.voice(timeMs, payload) ?? null)
  }

  send(command: StreamCommand): void {
    if (this.isOver) return
    if (command.t === 'goLive' && command.cmd !== undefined) {
      this.liveAsks.set(command.cmd, this.askedProfile)
    }
    if (this.isOpened && !this.input.timeline.isWaiting) this.stopWaiting()
    // A picture of another place comes, and may take longer than the one of the opening.
    else if (!this.isShown && isPosition(command)) this.wait(this.waitingMaxMs, 'no picture')
    this.handle?.send(command)
  }

  /** In a recording: the same stream goes on in it, as soon as the hub can. */
  setProfile(profile: MediaQuality): void {
    this.profileBefore = this.profile
    this.profile = profile
    this.askedProfile = profile
    this.send({ t: 'setProfile', profile })
  }

  /** What was served goes on. */
  profileRefused(): void {
    this.profile = this.profileBefore
  }

  /** `known`: the hub heard it before, and asks no more. */
  answers(codec: string): 'yes' | 'no' | 'known' {
    if (this.answered.has(codec)) return 'known'
    this.answered.add(codec)
    const canPlay = this.input.answers.ask(codec)
    this.handle?.send({ t: 'accept', yes: canPlay ? [codec] : [], no: canPlay ? [] : [codec] })
    return canPlay ? 'yes' : 'no'
  }

  /** Asks for the sound, or not any more: before the answer to the `open` there is nobody to ask. */
  fitsSound(): void {
    const { isAsked } = this.input.sound
    if (this.isOver || this.soundWord.isThere !== true || isAsked === this.isSoundAsked) return
    this.isSoundAsked = isAsked
    this.handle?.send({ t: 'setAudio', on: isAsked })
  }

  /** The picture is on the screen. */
  nowShown(): void {
    this.isShown = true
    this.waitingFor = null
    this.stopWaiting()
    if (!this.isOver) this.input.events.shown()
  }

  close(): void {
    this.isOver = true
    this.stopWaiting()
    this.handle?.close()
    this.feed.close()
  }

  private told(message: StreamMessage): void {
    const { events, now, timeline } = this.input
    switch (message.t) {
      case 'opened': {
        this.openedAt = now()
        this.canTalk = message.talk
        this.wait(this.openingMaxMs, 'no picture')
        this.input.events.opened()
        this.serves(message, message)
        this.hears({ ...this.soundWord, isThere: message.audio })
        this.fitsSound()
        return timeline.opened()
      }
      case 'profile':
        return this.serves(message, this.picture ?? { profiles: [], recorded: false })
      case 'state': {
        const { state } = message
        const isWaiting = state === 'waking' || state === 'converting'
        timeline.looks(isWaiting || state === 'loading')
        if (state === 'paused') timeline.hubStands()
        if (state === 'loading') return
        this.waitingFor = isWaiting ? state : null
        if (!isWaiting) return
        if (!this.isShown) this.wait(this.waitingMaxMs, state)
        return events.waiting(state)
      }
      case 'run':
        return this.begins(message)
      case 'clock': {
        if (message.run !== this.run?.number) return
        const { atMs, timeMs } = message
        this.places = [...this.places.slice(1 - PLACES_KEPT), { atMs, timeMs }]
        return
      }
      case 'gap':
        timeline.gap(message)
        return this.mayStopWaiting()
      case 'audio':
        this.hears(heardOf(this.soundWord, message))
        return this.fitsSound()
      case 'clipInfo':
        return events.clipInfo?.(message)
      case 'attach':
        return events.attached(message)
      case 'refused':
        return this.refused(message)
      case 'ended':
        if (timeline.ends(message)) return this.mayStopWaiting()
        return this.fail({ kind: 'ended', reason: message.reason })
      case 'talk.started':
      case 'talk.refused':
      case 'talk.ended':
      case 'talk.ack':
        return events.talk(message)
      default:
    }
  }

  private get openingMaxMs(): number {
    return this.startsRecorded ? this.waitingMaxMs : PICTURE_MAX_MS
  }

  private get waitingMaxMs(): number {
    return this.start.kind === 'clip' ? CLIP_WAITING_MAX_MS : WAITING_MAX_MS
  }

  private begins(message: RunMessage): void {
    const { timeline } = this.input
    const { run: number, atMs, rate, ptsBase, source } = message
    this.hasRuns = true
    const joins = timeline.joins(this, message)
    // An answer to an older command: the pictures of this number are not taken.
    if (joins === null) return
    if (source !== 'live') this.feed.records(joins)
    else if (this.run !== null) this.feed.restarts()
    const isOther = (this.run?.source ?? this.start.kind) !== source
    this.run = { number, source, atMs, rate, ptsBase }
    this.places = []
    if (source === 'live')
      this.liveProfile = this.liveAsks.get(message.cmd ?? -1) ?? this.liveProfile
    timeline.begins(this, message, this.feed.part)
    // The camera may have no sound where its recording has, and the other way round.
    if (!isOther || this.soundWord.isThere !== false) return
    this.hears({ ...this.soundWord, isThere: true })
    this.fitsSound()
  }

  private serves(message: ServedMessage, camera: CameraFacts): void {
    const { served, codecPath, reduced, auto = null } = message
    const { profiles, recorded } = camera
    this.picture = { profiles, recorded, served, codecPath, reduced, auto }
    this.answersFor(auto)
    this.input.events.served(this.picture)
  }

  /** "Automatic" would go up, and the hub does not know whether the device can show that. */
  private answersFor(auto: MediaAutoState | null): void {
    if (auto?.why !== 'codec-unasked' || auto.codec === undefined) return
    this.answers(auto.codec)
  }

  private hears(word: SoundWord): void {
    this.soundWord = word
    this.input.events.sound()
  }

  private refused(message: RefusedMessage): void {
    const { command, reason, codec, retryAfterS } = message
    if (command === 'setAudio') return this.hears({ ...this.soundWord, isSent: false, reason })
    if (command !== 'open') {
      // It showed live pictures by then, and did not hear of the quality.
      if (command === 'setProfile' && reason === 'command-unsupported') {
        this.askedProfile = this.profileBefore
      }
      // It is told there, and the last picture stays.
      this.input.timeline.refused(message)
      return this.mayStopWaiting()
    }
    if (reason === 'codec-unasked' && codec !== undefined && this.questions < CODEC_QUESTIONS_MAX) {
      this.questions += 1
      const canPlay = this.input.answers.ask(codec)
      if (this.start.kind === 'clip' && !this.mayAskForClip(codec, canPlay)) {
        const refusal = { reason: 'codec-unsupported', codec, retryAfterS: null } as const
        return this.fail({ kind: 'refused', refusal })
      }
      this.handle?.close()
      // The person may have gone on to another position while the hub looked at this one.
      this.input.timeline.opensAgain(this)
      return this.open()
    }
    this.fail({
      kind: 'refused',
      refusal: { reason, codec: codec ?? null, retryAfterS: retryAfterS ?? null },
    })
  }

  /** Each `open` of a clip goes to its camera: only for a new answer that lets it play. */
  private mayAskForClip(codec: string, canPlay: boolean): boolean {
    if (!canPlay || this.answered.has(codec)) return false
    this.answered.add(codec)
    return true
  }

  private media(header: MediaHeader, payload: Uint8Array): void {
    if (this.isOver) return
    // A config holds for the stream, not for its run: the hub may say it once for a stream or at
    // the start of each run, so it is kept also from a run whose pictures are not taken.
    if (header.kind === 'video-config') return this.configured(payload)
    if (this.hasRuns && header.run !== this.run?.number) return
    if (header.kind === 'audio-config' || header.kind === 'audio-frame') {
      return this.heard(header, payload)
    }
    if (header.kind !== 'video-unit') return
    this.pictureAt = this.input.now()
    this.firstPictureAt ??= this.pictureAt
    const { timeMs, flags } = header
    const { keyframe, burst, still } = flags
    const { part } = this.feed
    const isTarget = this.input.timeline.arrives({ part, timeMs, burst, still })
    const capturedAtMs = this.momentOf(timeMs)
    this.feed.picture({ timeMs, keyframe, burst, capturedAtMs, payload, still, isTarget })
  }

  private configured(payload: Uint8Array): void {
    const config = decodeVideoConfig(payload)
    if (!config.ok) return
    const { value } = config
    this.codec = value.codecString
    // It outlives the message it came in.
    const parameterSets = value.parameterSets.map((set) => set.slice())
    this.feed.config({ ...value, parameterSets })
  }

  private heard({ kind, timeMs }: MediaHeader, payload: Uint8Array): void {
    if (this.run !== null && this.run.rate !== SOUND_RATE) return
    const { sound } = this.input
    if (kind === 'audio-frame') return sound.frame(this.feed.part, timeMs, payload)
    const config = decodeAudioConfig(payload)
    // The owner hears why there is no sound.
    if (!config.ok) return sound.config(this.feed.part, null)
    const specificConfig = config.value.specificConfig.slice()
    sound.config(this.feed.part, { ...config.value, specificConfig })
  }

  private momentOf(timeMs: number): number | null {
    return this.run === null ? null : this.run.atMs + (timeMs - this.run.ptsBase) * this.run.rate
  }

  private wait(ms: number, detail: string): void {
    this.stopWaiting()
    this.timer = setTimeout(() => this.fail({ kind: 'late', detail }), ms)
  }

  /** There may be an answer, and no picture to wait for. */
  private mayStopWaiting(): void {
    if (!this.input.timeline.isWaiting) this.stopWaiting()
  }

  private stopWaiting(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private fail(failure: StreamFailure): void {
    if (this.isOver) return
    this.close()
    this.input.events.failed(failure)
  }
}

type ServedMessage = Extract<HubMessage, { t: 'opened' | 'profile' }>
type RefusedMessage = Extract<HubMessage, { t: 'refused' }>
type RunMessage = Extract<HubMessage, { t: 'run' }>
type CameraFacts = Pick<OpenedPicture, 'profiles' | 'recorded'>

type ClipInfoSaid = Extract<HubMessage, { t: 'clipInfo' }>

function wireStart(start: ViewStart, intent: ViewStreamInput['intent']): MediaStart {
  switch (start.kind) {
    case 'live':
      return { kind: 'live', intent }
    case 'recorded':
      return { kind: 'recorded', atMs: start.atMs }
    case 'clip': {
      const { clipId, provider, offsetMs = 0 } = start
      return { kind: 'clip', clipId, provider, offsetMs }
    }
  }
}

const POSITIONS: ReadonlySet<StreamCommand['t']> = new Set([
  'seek',
  'scrubTo',
  'scrubCommit',
  'goLive',
  'resume',
])
const isPosition = ({ t }: StreamCommand): boolean => POSITIONS.has(t)
