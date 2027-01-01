/**
 * The sound of a live view on the page's connection for sound, apart from its pictures. On one
 * connection a frame of sound waits behind every picture that is sent again; on its own it does not.
 *
 * The pictures lead, as ever: the sound is placed on the timeline of the picture that is shown, and
 * the sink keeps it there, stops it with a picture that stands and never lets it run ahead. Where a
 * frame belongs is what the hub says of the run of the pictures (`clock`), every time it moves it. A
 * hub that does not say it is read instead: the same frame on both connections while both carry the
 * sound, or else the clocks the two runs were opened with, and again every minute, because the hub
 * moves the clock of the pictures with that of the camera.
 *
 * The stream of the pictures carries the sound until the other one has joined it, and carries it
 * again before the other one is let go; when the other one ends or stops bringing sound, at once. A
 * talk that goes over this stream keeps it until it is over, whatever becomes of the sound: a stream
 * that brings none while one talks is judged again after. A stream given up releases this view's hold
 * only; the connection is closed only when it answers no probe. Whatever
 * keeps the sound from its own connection is said to nobody.
 */
import type { AudioConfig, MediaQuality } from '@dominevo/types/media-protocol'
import {
  SOUND_SIGN_APART_MS,
  SOUND_WEAK_SIGNS,
  SOUND_WEAK_WITHIN_MS,
  type SoundHold,
  type SoundLink,
} from '../connection'
import type { PicturePart } from '../sink'
import type { TalkStream, TalkWord } from '../talk'
import { signOfLifeWithin } from './sign-of-life'
import { SoundStream } from './sound-stream'
import type { ViewSound } from './view-sound'
import type { LiveClock, StreamFailure } from './view-stream'

/** Both connections carry the sound for so long at most before the clocks of the runs are taken. */
export const SOUND_MATCH_MAX_MS = 1_500
/** Between two looks at where the hub places the sound now, where it does not say so. */
export const SOUND_CHECK_EVERY_MS = 60_000
/** One look lasts so long at most. */
export const SOUND_CHECK_MAX_MS = 5_000
/** The stream brings no sound for so long while pictures arrive: the other one carries it again. */
export const SOUND_STALL_MS = 1_500
/** Given back on purpose, it is carried here for so long at most until the other stream brings it. */
export const SOUND_BACK_MAX_MS = 1_500
/** What it gained shows in this time after it took over, once the sound has settled. */
export const SOUND_GAIN_WITHIN_MS = 20_000
export const SOUND_SETTLES_MS = 5_000
const WATCH_EVERY_MS = 250
/** A picture arrived within this: the pictures run. */
const PICTURES_RUN_MS = 500
/** The newest frames of each connection, to find the same one on the other. */
const KEPT_FRAMES = 96
/** Two frames so close are the same one, or follow each other without a hole. */
const HALF_FRAME_MS = 10
const FRAME_SAMPLES = 1024
/** Two placings of one frame are the same within this. */
const SAME_MS = 2
/** So many frames in a row say the same before it is believed. */
const PAIRS_NEEDED = 2
/** A stream without pictures asks for no place on a screen. */
const NO_CLOCK = { begins: (): PicturePart => ({ feed: 0 }), arrived: (): void => undefined }

type SoundOfStream = Pick<ViewSound, 'isAsked' | 'config' | 'frame'>

interface HeardFrame {
  readonly timeMs: number
  readonly payload: Uint8Array
}

interface HeardBeside extends HeardFrame {
  readonly part: PicturePart
}

interface Pairing {
  readonly offsetMs: number
  readonly count: number
}

export interface SoundApartInput {
  readonly link: SoundLink
  readonly camera: number
  /** Of the view: it plays what either connection brings. */
  readonly sound: SoundOfStream
  /** The page can talk. */
  readonly talks: boolean
  /** The clocks of the streams that show the camera live, the one on the screen first. */
  readonly pictures: () => readonly LiveClock[]
  /** When the newest picture of the camera arrived, on `now`. `null`: none yet. */
  readonly pictureAt: () => number | null
  /** The view shows its camera live, and has a stream for it. */
  readonly isLive: () => boolean
  /** The stream of the camera that is shown: the sound is taken from the same one. */
  readonly profile: () => MediaQuality
  readonly isTalking: () => boolean
  /** Who carries the sound, or the talk, may be another: the streams and the talk of the view fit. */
  readonly changed: () => void
  readonly talk: (stream: TalkStream, word: TalkWord) => void
  readonly now: () => number
}

const isSame = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, at) => byte === other[at])

export class SoundApart {
  /** What the streams with pictures are given in place of the sound of the view. */
  readonly ofPictures: SoundOfStream
  private readonly stopListening: () => void
  private hold: SoundHold | null = null
  private stream: SoundStream | null = null
  private opening = 0
  /** This stream ended by itself: not again until the sound is asked for anew. */
  private hasGivenUp = false
  private isCarrying = false
  private isChecking = false
  private talksHere = false
  /** No sound came while one talked over this stream, and none since. */
  private hasStalled = false
  /** The sound is being given back: the stream with the pictures is asked, and has until then. */
  private backBy: number | null = null
  private config: AudioConfig | null = null
  /** Parts that were told the config of this stream. */
  private introduced = new WeakSet<PicturePart>()
  /** What the streams with pictures said of their own sound, for when they carry it again. */
  private readonly ownConfigs = new WeakMap<PicturePart, AudioConfig | null>()
  private apart: readonly HeardFrame[] = []
  private beside: readonly HeardBeside[] = []
  /** Where the hub places the sound of this stream on a part, as read from a frame both brought. */
  private measured = new WeakMap<PicturePart, number>()
  private pairing = new WeakMap<PicturePart, Pairing>()
  /** The newest frame each part was given, by either connection. */
  private readonly newest = new WeakMap<PicturePart, number>()
  /** Where one connection took the sound over from the other: what it brings up to there was given. */
  private floors = new WeakMap<PicturePart, number>()
  private matchUntil: number | null = null
  private checkAt = 0
  private carriedAt: number | null = null
  private heardAt: number | null = null
  /** When sound was late although it came over its own connection. */
  private signs: readonly number[] = []
  private watch: ReturnType<typeof setInterval> | null = null
  private hasBegun = false
  private isOver = false

  constructor(private readonly input: SoundApartInput) {
    const { sound } = input
    // While the other connection carries it, a stream with pictures sends none, but for a look.
    const asksPictures = (): boolean =>
      sound.isAsked && (!this.isCarrying || this.isChecking || this.backBy !== null)
    this.ofPictures = {
      get isAsked() {
        return asksPictures()
      },
      config: (part, config) => {
        this.ownConfigs.set(part, config)
        if (!this.isCarrying) sound.config(part, config)
      },
      frame: (part, timeMs, payload) => this.heardBeside(part, timeMs, payload),
    }
    this.stopListening = input.link.onChanged(() => this.fit())
  }

  /** The stream a talk goes over. `null`: over the one with the pictures. */
  get talkStream(): TalkStream | null {
    return this.talksHere ? this.stream : null
  }

  /** The sound of the view comes over the connection for sound now. */
  get carries(): boolean {
    return this.isCarrying
  }

  begin(): void {
    this.hasBegun = true
    this.fit()
  }

  /** Something changed that decides where the sound belongs. */
  fit(): void {
    if (this.isOver || !this.hasBegun) return
    const { link, sound, isLive, profile, isTalking } = this.input
    const isHeard = sound.isAsked && isLive()
    if (!link.isWanted || !isHeard) {
      this.hasGivenUp = false
      // Where it is still heard, the other stream brings it first.
      return this.leaves(isHeard)
    }
    if (this.backBy !== null && this.stream?.profile === profile()) this.stays()
    // The hub would keep a second stream of the camera for the sound alone.
    if (this.stream !== null && this.stream.profile !== profile() && !isTalking()) this.leaves(true)
    if (this.hold === null && !this.hasGivenUp) void this.open()
    else if (this.canTakeOver) this.takesOver()
    this.movesTalk()
  }

  /** A talk ended: the next one goes where the sound is, and a stream kept for it may go. */
  talkEnded(): void {
    if (this.isOver) return
    if (this.hasStalled) return this.stalled()
    if (this.hasGivenUp) return this.leaves()
    this.fit()
  }

  /** The view heard its sound arrive after its moment. */
  lateSeen(): void {
    if (this.isOver) return
    const { link, now } = this.input
    if (!this.isCarrying || this.carriedAt === null) return link.weakSeen()
    const at = now()
    const since = at - this.carriedAt
    if (since < SOUND_SETTLES_MS || since > SOUND_GAIN_WITHIN_MS) return
    if (at - (this.signs.at(-1) ?? Number.NEGATIVE_INFINITY) < SOUND_SIGN_APART_MS) return
    this.signs = [...this.signs.filter((sign) => at - sign < SOUND_WEAK_WITHIN_MS), at]
    // It is as late on its own connection: the line is not what keeps it.
    if (this.signs.length >= SOUND_WEAK_SIGNS) link.noGain()
  }

  close(): void {
    if (this.isOver) return
    this.isOver = true
    this.stopListening()
    this.stopsWatching()
    this.opening += 1
    this.stream?.close()
    this.stream = null
    this.hold?.release()
    this.hold = null
  }

  private get canTakeOver(): boolean {
    const isAsked = this.input.sound.isAsked && this.input.isLive()
    return this.stream !== null && !this.isCarrying && !this.hasGivenUp && isAsked
  }

  private async open(): Promise<void> {
    const { link, camera, talks, now } = this.input
    const hold = link.hold()
    this.hold = hold
    this.opening += 1
    const { opening } = this
    const connection = await hold.acquire()
    if (opening !== this.opening || this.hold !== hold) return
    if (connection === null) return this.leavesNow()
    hold.probe(connection, signOfLifeWithin(connection.roundTripMs))
    const stream: SoundStream = new SoundStream({
      connection,
      sound: {
        isAsked: true,
        config: (_part, config) => this.configured(stream, config),
        frame: (_part, timeMs, payload) => this.heardApart(stream, timeMs, payload),
      },
      clock: NO_CLOCK,
      talk: talks && connection.features.includes('talk'),
      camera,
      profile: this.input.profile(),
      // The pictures woke the camera, or did not: the sound wakes none.
      intent: 'glance',
      now,
      events: {
        opened: () => this.movesTalk(),
        waiting: () => undefined,
        sound: () => this.hubSaid(stream),
        talk: (word) => this.input.talk(stream, word),
        failed: (failure) => this.failed(stream, failure),
      },
    })
    this.stream = stream
    this.watch = setInterval(() => this.watches(), WATCH_EVERY_MS)
    stream.open()
  }

  private hubSaid(stream: SoundStream): void {
    if (stream !== this.stream) return
    const { isThere, isSent, reason } = stream.soundWord
    // It has none to give, or gives none now: the stream with the pictures says why.
    if (isThere === false || (isSent === false && reason !== 'not-asked')) this.givesUp()
  }

  private failed(stream: SoundStream, failure: StreamFailure): void {
    if (stream !== this.stream) return
    // The talk on it is over with it.
    this.talksHere = false
    // No answer to its `open`: the connection may be dead. Busy closes this stream and no more.
    if (failure.kind === 'late') this.hold?.probe(stream.connection)
    if (failure.kind !== 'lost') return this.givesUp()
    // The link knows when another one may be made.
    this.hold?.lost(stream.connection)
    this.leavesNow()
  }

  private givesUp(): void {
    this.hasGivenUp = true
    this.leaves()
  }

  /** What is checked by the clock: a stream that went quiet, and a giving back that takes too long. */
  private watches(): void {
    const { stream } = this
    if (stream === null) return
    const { now, pictureAt } = this.input
    const at = now()
    if (this.backBy !== null && at >= this.backBy) return this.leavesNow()
    if (!this.isCarrying || this.heardAt === null || at - this.heardAt < SOUND_STALL_MS) return
    const arrived = pictureAt()
    // The whole line stands: the pictures stand too, and their sound with them.
    if (arrived === null || at - arrived > PICTURES_RUN_MS) return
    this.stalled()
  }

  /**
   * The stream brings no sound although pictures arrive. Under a running talk only the sound goes
   * back; else the stream goes, and the connection only if it does not answer.
   */
  private stalled(): void {
    const { stream } = this
    if (this.talksHere && this.input.isTalking()) {
      this.hasStalled = true
      // What it brought before is nothing to take over with.
      this.apart = []
      this.matchUntil = null
      return this.standsBy()
    }
    if (stream !== null) this.hold?.probe(stream.connection)
    this.hasGivenUp = true
    this.leavesNow()
  }

  /**
   * The sound is the matter of the streams with pictures again.
   * @param handsBack it is still heard: this stream carries it until the other one brings it.
   */
  private leaves(handsBack = false): void {
    if (this.stream === null && this.hold === null) return
    // Somebody talks over it: only the sound goes back, and the stream when the talk is over.
    if (this.talksHere && this.input.isTalking()) return this.standsBy()
    if (!handsBack || !this.isCarrying) return this.leavesNow()
    if (this.backBy !== null) return
    this.backBy = this.input.now() + SOUND_BACK_MAX_MS
    this.isChecking = false
    // A talk that begins now goes over the stream with the pictures.
    this.talksHere = false
    this.input.changed()
  }

  /** It was on its way back, and belongs here after all. */
  private stays(): void {
    this.backBy = null
    this.movesTalk()
    this.input.changed()
  }

  private standsBy(): void {
    this.backBy = null
    this.isChecking = false
    if (!this.isCarrying) return
    this.isCarrying = false
    this.givesBack()
    this.input.changed()
  }

  private leavesNow(): void {
    const { stream, hold } = this
    if (stream === null && hold === null) return
    this.stopsWatching()
    this.opening += 1
    this.stream = null
    this.hold = null
    const wasCarrying = this.isCarrying
    this.isCarrying = false
    this.isChecking = false
    this.talksHere = false
    this.hasStalled = false
    this.backBy = null
    this.config = null
    this.introduced = new WeakSet()
    this.apart = []
    this.beside = []
    this.measured = new WeakMap()
    this.pairing = new WeakMap()
    this.matchUntil = null
    this.carriedAt = null
    this.heardAt = null
    this.signs = []
    if (wasCarrying) this.givesBack()
    // First: the talk on it hears that it is over, and the streams ask for their sound.
    this.input.changed()
    stream?.close()
    hold?.release()
  }

  private stopsWatching(): void {
    if (this.watch !== null) clearInterval(this.watch)
    this.watch = null
  }

  /** The streams with pictures play their own sound again, from after what this one brought. */
  private givesBack(): void {
    this.floors = new WeakMap()
    for (const { part } of this.input.pictures()) {
      const newest = this.newest.get(part)
      if (newest !== undefined) this.floors.set(part, newest)
      const config = this.ownConfigs.get(part)
      if (config !== undefined) this.input.sound.config(part, config)
    }
  }

  private movesTalk(): void {
    if (this.input.isTalking()) return
    const { stream } = this
    const isStaying = this.isCarrying && this.backBy === null
    const talksHere = isStaying && stream?.isOpened === true && stream.canTalk
    if (talksHere === this.talksHere) return
    this.talksHere = talksHere
    this.input.changed()
  }

  private configured(stream: SoundStream, config: AudioConfig | null): void {
    if (stream !== this.stream) return
    // Nothing can be played of it.
    if (config === null) return this.givesUp()
    this.config = config
    this.introduced = new WeakSet()
  }

  /** @returns it was given already, by the connection that carried the sound before this one. */
  private isBelow(part: PicturePart, timeMs: number): boolean {
    const floor = this.floors.get(part)
    if (floor === undefined) return false
    if (timeMs <= floor + HALF_FRAME_MS) return true
    this.floors.delete(part)
    return false
  }

  private heardBeside(part: PicturePart, timeMs: number, payload: Uint8Array): void {
    // It brings the sound again: what was given back is there.
    if (this.backBy !== null && this.isCarrying) {
      this.leavesNow()
      // The sound may belong here anew, on another stream.
      this.fit()
    }
    if (!this.isCarrying && !this.isBelow(part, timeMs)) {
      this.newest.set(part, timeMs)
      this.input.sound.frame(part, timeMs, payload)
    }
    if (this.stream === null) return
    this.beside = [
      ...this.beside.slice(1 - KEPT_FRAMES),
      { part, timeMs, payload: payload.slice() },
    ]
    const same = this.apart.filter((frame) => isSame(frame.payload, payload))
    const [only] = same
    if (same.length === 1 && only !== undefined) this.pairs(part, timeMs - only.timeMs)
    if (this.canTakeOver && this.hasJoined) this.takesOver()
  }

  private heardApart(stream: SoundStream, timeMs: number, payload: Uint8Array): void {
    if (stream !== this.stream) return
    const frame = { timeMs, payload: payload.slice() }
    // Nobody listens: what it brings is not kept for when somebody does.
    const kept = this.input.sound.isAsked ? this.apart.slice(1 - KEPT_FRAMES) : []
    this.apart = [...kept, frame]
    const now = this.input.now()
    this.heardAt = now
    this.hasStalled = false
    this.matchUntil ??= now + SOUND_MATCH_MAX_MS
    const same = this.beside.filter((other) => isSame(other.payload, payload))
    const [only] = same
    if (same.length === 1 && only !== undefined) this.pairs(only.part, only.timeMs - timeMs)
    if (this.isCarrying) {
      this.gives(frame)
      return this.looksAgain(now)
    }
    if (this.canTakeOver && (this.hasJoined || now >= this.matchUntil)) this.takesOver()
  }

  /** The hub says where it places sound on the picture that is shown: nothing has to be read. */
  private get isTold(): boolean {
    return (this.input.pictures()[0]?.heard.length ?? 0) > 0
  }

  /** The stream with the pictures brought all the sound before what this one holds: no hole. */
  private get hasJoined(): boolean {
    const [shown] = this.input.pictures()
    const [first] = this.apart
    if (!this.isTold || shown === undefined || first === undefined || this.config === null) {
      return false
    }
    const offsetMs = this.offsetOn(shown, first.timeMs)
    const newest = this.newest.get(shown.part)
    if (offsetMs === null) return false
    const frameMs = (FRAME_SAMPLES * 1000) / this.config.sampleRate
    return newest === undefined || first.timeMs + offsetMs <= newest + frameMs * 1.5
  }

  /** One frame came over both connections: the hub placed it there on the part. */
  private pairs(part: PicturePart, offsetMs: number): void {
    if (this.isTold) return
    const before = this.pairing.get(part)
    const agrees = before !== undefined && Math.abs(before.offsetMs - offsetMs) <= SAME_MS
    const pairing = { offsetMs, count: agrees ? before.count + 1 : 1 }
    this.pairing.set(part, pairing)
    if (pairing.count < PAIRS_NEEDED) return
    this.measured.set(part, offsetMs)
    if (this.isChecking) this.looked()
    else if (this.canTakeOver) this.takesOver()
  }

  /** From here on the view plays what this stream brings, from the frame after the last it has. */
  private takesOver(): void {
    const [shown] = this.input.pictures()
    const [first] = this.apart
    if (this.isCarrying || this.config === null || shown === undefined || first === undefined) {
      return
    }
    if (this.offsetOn(shown, first.timeMs) === null) return
    this.isCarrying = true
    this.backBy = null
    const now = this.input.now()
    this.carriedAt = now
    this.signs = []
    this.checkAt = now + SOUND_CHECK_EVERY_MS
    this.floors = new WeakMap()
    for (const { part } of this.input.pictures()) {
      const newest = this.newest.get(part)
      if (newest !== undefined) this.floors.set(part, newest)
    }
    for (const frame of this.apart) this.gives(frame)
    this.movesTalk()
    this.input.changed()
  }

  private gives({ timeMs, payload }: HeardFrame): void {
    const { config } = this
    if (config === null) return
    for (const picture of this.input.pictures()) {
      const offsetMs = this.offsetOn(picture, timeMs)
      if (offsetMs === null) continue
      const { part } = picture
      const placedMs = Math.round(timeMs + offsetMs)
      // The stream with the pictures brought it already.
      if (this.isBelow(part, placedMs)) continue
      if (!this.introduced.has(part)) {
        this.introduced.add(part)
        this.input.sound.config(part, config)
      }
      this.newest.set(part, placedMs)
      this.input.sound.frame(part, placedMs, payload)
    }
  }

  /** What is added to a time of this stream for the time on a run of the pictures of the same moment. */
  private offsetOn({ part, atMs, ptsBase, heard }: LiveClock, timeMs: number): number | null {
    const own = this.stream?.liveClock ?? null
    const [first] = heard
    if (first !== undefined) {
      if (own === null) return null
      const heardAt = own.atMs + (timeMs - own.ptsBase)
      // The place the hub had at that moment; before its first word, that one.
      const place = heard.findLast((one) => one.atMs <= heardAt) ?? first
      return place.timeMs - place.atMs + own.atMs - own.ptsBase
    }
    const measured = this.measured.get(part)
    if (measured !== undefined) return measured
    return own === null ? null : own.atMs - own.ptsBase - (atMs - ptsBase)
  }

  /** The stream with the pictures sends its sound for a moment, to be compared with. */
  private looksAgain(now: number): void {
    if (this.isTold || this.backBy !== null) return
    if (this.isChecking) {
      if (now >= this.checkAt) this.looked()
      return
    }
    if (now < this.checkAt) return
    this.isChecking = true
    this.checkAt = now + SOUND_CHECK_MAX_MS
    this.beside = []
    this.pairing = new WeakMap()
    this.input.changed()
  }

  private looked(): void {
    this.isChecking = false
    this.checkAt = this.input.now() + SOUND_CHECK_EVERY_MS
    this.input.changed()
  }
}
