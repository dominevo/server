/**
 * The sound of a live view on the page's connection for sound, apart from its pictures. On one
 * connection a frame of sound waits behind every picture that is sent again; on its own it does not.
 *
 * The pictures lead, as ever: the sound is placed on the timeline of the picture that is shown, and
 * the sink keeps it there, stops it with a picture that stands and never lets it run ahead. Where a
 * frame belongs is read from the same frame on both connections while both carry the sound, which is
 * the hub's own placing; without that, from the clocks the two runs were opened with. It is looked at
 * again every few minutes, because the hub moves the clock of the pictures with that of the camera.
 *
 * The stream of the pictures carries the sound until the other one delivers, and carries it again the
 * moment the other one ends: it never falls silent for longer than sound takes to start. Whatever
 * keeps the sound from its own connection is said to nobody.
 */
import type { AudioConfig, MediaQuality } from '@dominevo/types/media-protocol'
import type { SoundHold, SoundLink } from '../connection'
import type { PicturePart } from '../sink'
import type { TalkStream, TalkWord } from '../talk'
import { SoundStream } from './sound-stream'
import type { ViewSound } from './view-sound'
import type { LiveClock, StreamFailure } from './view-stream'

/** Both connections carry the sound for so long at most before the clocks of the runs are taken. */
export const SOUND_MATCH_MAX_MS = 1_500
/** Between two looks at where the hub places the sound now. */
export const SOUND_CHECK_EVERY_MS = 300_000
/** One look lasts so long at most. */
export const SOUND_CHECK_MAX_MS = 5_000
/** The newest frames of each connection, to find the same one on the other. */
const KEPT_FRAMES = 48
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
  private matchUntil: number | null = null
  private checkAt = 0
  private hasBegun = false
  private isOver = false

  constructor(private readonly input: SoundApartInput) {
    const { sound } = input
    // While the other connection carries it, a stream with pictures sends none, but for a look.
    const asksPictures = (): boolean => sound.isAsked && (!this.isCarrying || this.isChecking)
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
    if (!link.isWanted || !sound.isAsked || !isLive()) {
      this.hasGivenUp = false
      return this.leaves()
    }
    // The hub would keep a second stream of the camera for the sound alone.
    if (this.stream !== null && this.stream.profile !== profile() && !isTalking()) this.leaves()
    if (this.hold === null && !this.hasGivenUp) void this.open()
    this.movesTalk()
  }

  /** A talk ended: the next one goes where the sound is. */
  talkEnded(): void {
    if (!this.isOver) this.movesTalk()
  }

  close(): void {
    if (this.isOver) return
    this.isOver = true
    this.stopListening()
    this.opening += 1
    this.stream?.close()
    this.stream = null
    this.hold?.release()
    this.hold = null
  }

  private async open(): Promise<void> {
    const { link, camera, talks, now } = this.input
    const hold = link.hold()
    this.hold = hold
    this.opening += 1
    const { opening } = this
    const connection = await hold.acquire()
    if (opening !== this.opening || this.hold !== hold) return
    if (connection === null) return this.leaves()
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
    if (failure.kind !== 'lost') return this.givesUp()
    // The link knows when another one may be made.
    this.hold?.lost(stream.connection)
    this.leaves()
  }

  private givesUp(): void {
    this.hasGivenUp = true
    this.leaves()
  }

  /** The sound is the matter of the streams with pictures again, and the connection may go. */
  private leaves(): void {
    const { stream, hold } = this
    if (stream === null && hold === null) return
    this.opening += 1
    this.stream = null
    this.hold = null
    const wasCarrying = this.isCarrying
    this.isCarrying = false
    this.isChecking = false
    this.talksHere = false
    this.config = null
    this.introduced = new WeakSet()
    this.apart = []
    this.beside = []
    this.measured = new WeakMap()
    this.pairing = new WeakMap()
    this.matchUntil = null
    if (wasCarrying) this.givesBack()
    // First: the talk on it hears that it is over, and the streams ask for their sound.
    this.input.changed()
    stream?.close()
    hold?.release()
  }

  /** The streams with pictures play their own sound again, as they said it is made. */
  private givesBack(): void {
    for (const { part } of this.input.pictures()) {
      const config = this.ownConfigs.get(part)
      if (config !== undefined) this.input.sound.config(part, config)
    }
  }

  private movesTalk(): void {
    if (this.input.isTalking()) return
    const { stream } = this
    const talksHere = this.isCarrying && stream?.isOpened === true && stream.canTalk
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

  private heardBeside(part: PicturePart, timeMs: number, payload: Uint8Array): void {
    if (!this.isCarrying) {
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
  }

  private heardApart(stream: SoundStream, timeMs: number, payload: Uint8Array): void {
    if (stream !== this.stream) return
    const frame = { timeMs, payload: payload.slice() }
    this.apart = [...this.apart.slice(1 - KEPT_FRAMES), frame]
    const now = this.input.now()
    this.matchUntil ??= now + SOUND_MATCH_MAX_MS
    const same = this.beside.filter((other) => isSame(other.payload, payload))
    const [only] = same
    if (same.length === 1 && only !== undefined) this.pairs(only.part, only.timeMs - timeMs)
    if (this.isCarrying) {
      this.gives(frame)
      return this.looksAgain(now)
    }
    if (now >= this.matchUntil) this.takesOver()
  }

  /** One frame came over both connections: the hub placed it there on the part. */
  private pairs(part: PicturePart, offsetMs: number): void {
    const before = this.pairing.get(part)
    const agrees = before !== undefined && Math.abs(before.offsetMs - offsetMs) <= SAME_MS
    const pairing = { offsetMs, count: agrees ? before.count + 1 : 1 }
    this.pairing.set(part, pairing)
    if (pairing.count < PAIRS_NEEDED) return
    this.measured.set(part, offsetMs)
    if (this.isChecking) this.looked()
    else if (!this.isCarrying) this.takesOver()
  }

  /** From here on the view plays what this stream brings, from the frame after the last it has. */
  private takesOver(): void {
    const [shown] = this.input.pictures()
    if (this.isCarrying || this.config === null || shown === undefined) return
    if (this.offsetOn(shown) === null) return
    this.isCarrying = true
    this.checkAt = this.input.now() + SOUND_CHECK_EVERY_MS
    for (const frame of this.apart) this.gives(frame)
    this.movesTalk()
    this.input.changed()
  }

  private gives({ timeMs, payload }: HeardFrame): void {
    const { config } = this
    if (config === null) return
    const frameMs = (1024 * 1000) / config.sampleRate
    for (const picture of this.input.pictures()) {
      const offsetMs = this.offsetOn(picture)
      if (offsetMs === null) continue
      const { part } = picture
      const placedMs = Math.round(timeMs + offsetMs)
      // The stream with the pictures brought it already.
      if (placedMs <= (this.newest.get(part) ?? Number.NEGATIVE_INFINITY) + frameMs / 2) continue
      if (!this.introduced.has(part)) {
        this.introduced.add(part)
        this.input.sound.config(part, config)
      }
      this.newest.set(part, placedMs)
      this.input.sound.frame(part, placedMs, payload)
    }
  }

  /** A time of this stream, and the time on a run of the pictures that is the same moment. */
  private offsetOn({ part, atMs, ptsBase }: LiveClock): number | null {
    const measured = this.measured.get(part)
    if (measured !== undefined) return measured
    const own = this.stream?.liveClock ?? null
    return own === null ? null : own.atMs - own.ptsBase - (atMs - ptsBase)
  }

  /** The stream with the pictures sends its sound for a moment, to be compared with. */
  private looksAgain(now: number): void {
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
