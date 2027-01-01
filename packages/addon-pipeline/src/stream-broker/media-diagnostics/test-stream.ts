/**
 * The one stream a test of the live protocol opens (planning#1792), on the page's own connection
 * (`MediaConnection`): every message of it is counted, and its sound is handed to who plays it. It
 * decides nothing about the sound: it asks the hub for it, or not any more, as it is told.
 */
import {
  type AudioConfig,
  decodeAudioConfig,
  type MediaHeader,
  type PageMessage,
  type ReceivingMeter,
} from '@dominevo/types'
import type {
  LiveClock,
  MediaConnection,
  MediaStreamHandle,
  PicturePart,
  SoundPlace,
  StreamMessage,
} from '@dominevo/ui-library/media-player/without-screen'

/** So many places of sound are kept of a run: the hub moves it seldom. */
const PLACES_KEPT = 8
/** Sound belongs to pictures that are shown at their own speed. */
const SOUND_RATE = 1

/** Who plays the sound of the stream, and says whether this stream is to bring it. */
export interface SoundOfTestStream {
  readonly isAsked: boolean
  config(part: PicturePart, config: AudioConfig | null): void
  frame(part: PicturePart, timeMs: number, payload: Uint8Array): void
}

export type TestOpen = Omit<Extract<PageMessage, { t: 'open' }>, 'stream'>

export interface TestStreamInput {
  readonly connection: MediaConnection
  readonly open: TestOpen
  /** Made for the number the stream was given. */
  readonly meterOf: (stream: number) => ReceivingMeter
  /** `null`: the sound is counted, and nobody plays it. */
  readonly sound: SoundOfTestStream | null
  /**
   * The hub said what it serves, at the opening and at every change of it, or the stream is over:
   * the moments a page looks again at where its sound belongs.
   */
  readonly changed: () => void
  /** A run of pictures began: what was shown of the one before is over. */
  readonly begins: () => void
  /** A picture that is there to be shown, at its time on the run. */
  readonly picture: (timeMs: number) => void
  /** Since the `open` left. */
  readonly since: () => number
  readonly now: () => number
}

type Run = Pick<
  Extract<StreamMessage, { t: 'run' }>,
  'run' | 'source' | 'atMs' | 'ptsBase' | 'rate'
>

export class TestStream {
  readonly part: PicturePart = { feed: 1 }
  /** What the hub serves it as. `null`: it did not answer yet. */
  served: string | null = null
  isOpened = false
  private handle: MediaStreamHandle | null = null
  private meter: ReceivingMeter | null = null
  private run: Run | null = null
  private places: readonly SoundPlace[] = []
  private pictureAt: number | null = null
  private hasSound = false
  private isSoundAsked: boolean

  constructor(private readonly input: TestStreamInput) {
    this.isSoundAsked = input.open.audio
  }

  /** Of the live pictures it brings at their own speed. `null`: it brings none such now. */
  get liveClock(): LiveClock | null {
    const { run, part, places } = this
    if (run === null || run.source !== 'live' || run.rate !== SOUND_RATE) return null
    return { part, atMs: run.atMs, ptsBase: run.ptsBase, heard: places }
  }

  /** When its newest picture arrived. `null`: none yet. */
  get pictureArrivedAt(): number | null {
    return this.pictureAt
  }

  /** `null`: the connection has no room for it, or is over. */
  open(): ReceivingMeter | null {
    const { connection, open, meterOf } = this.input
    this.handle = connection.stream({
      // Nothing waits to be shown: the test draws no picture.
      bufferMs: () => 0,
      events: {
        message: (message) => this.told(message),
        media: (header, payload) => this.media(header, payload),
        lost: (end) => {
          if (end !== 'link') this.meter?.text({ t: 'bye', reason: end }, this.input.since())
          this.isOpened = false
          this.input.changed()
        },
      },
    })
    if (this.handle === null) return null
    this.meter = meterOf(this.handle.id)
    this.handle.send(open)
    return this.meter
  }

  /** Asks the hub for the sound, or not any more, as who plays it says now. */
  fitsSound(): void {
    const { sound } = this.input
    if (sound === null || !this.isOpened || !this.hasSound) return
    if (sound.isAsked === this.isSoundAsked) return
    this.isSoundAsked = sound.isAsked
    this.handle?.send({ t: 'setAudio', on: sound.isAsked })
  }

  close(): void {
    this.handle?.close()
    this.handle = null
  }

  private told(message: StreamMessage): void {
    this.meter?.text(message, this.input.since())
    switch (message.t) {
      case 'opened':
        this.isOpened = true
        this.hasSound = message.audio
        this.served = message.served
        this.fitsSound()
        return this.input.changed()
      case 'profile':
        this.served = message.served
        return this.input.changed()
      case 'ended':
        this.isOpened = false
        return this.input.changed()
      case 'run':
        this.run = message
        this.places = []
        return this.input.begins()
      case 'clock': {
        if (message.run !== this.run?.run) return
        const { atMs, timeMs } = message
        this.places = [...this.places.slice(1 - PLACES_KEPT), { atMs, timeMs }]
        return
      }
      case 'audio':
        return this.fitsSound()
      default:
    }
  }

  private media(header: MediaHeader, payload: Uint8Array): void {
    const { sound, since, now, picture } = this.input
    this.meter?.media(header, payload.byteLength, since())
    const { kind, timeMs, flags } = header
    if (this.run !== null && header.run !== this.run.run) return
    if (kind === 'video-unit') {
      if (flags.burst || flags.still) return
      this.pictureAt = now()
      return picture(timeMs)
    }
    if (sound === null) return
    if (kind === 'audio-frame') return sound.frame(this.part, timeMs, payload)
    if (kind !== 'audio-config') return
    const config = decodeAudioConfig(payload)
    sound.config(
      this.part,
      config.ok ? { ...config.value, specificConfig: config.value.specificConfig.slice() } : null,
    )
  }
}
