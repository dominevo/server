/**
 * One stream without pictures (`open` with `pictures: false`): the sound of a live camera, and the talk
 * through it. It tells its owner once how it ended.
 */
import {
  decodeAudioConfig,
  type MediaHeader,
  type MediaQuality,
} from '@dominevo/types/media-protocol'
import type { MediaConnection, MediaStreamHandle, StreamMessage } from '../connection'
import type { PicturePart, SoundClock } from '../sink'
import type { TalkSaid, TalkStream, TalkWord } from '../talk'
import { heardOf, type SoundWord } from './sound-news'
import type { ViewSound } from './view-sound'
import type { LiveClock } from './view-stream'
import { type StreamFailure, WAITING_MAX_MS, type WaitingFor } from './view-stream'
import type { OpenIntent } from './wake-pass'

/**
 * To the answer of the hub. It has none before it knows whether the camera has sound, which it waits
 * for up to 5 s where the camera does not say; the camera is dialled before that.
 */
export const SOUND_OPENED_MAX_MS = 12_000
/** A stream without pictures asks no decoder. */
const NO_CODECS = { yes: [], no: [] }

export interface SoundStreamEvents {
  opened(): void
  waiting(what: WaitingFor): void
  /** The hub said something of the sound. */
  sound(): void
  /** ... or of the talk. */
  talk(word: TalkWord): void
  failed(failure: StreamFailure): void
}

export interface SoundStreamInput {
  readonly connection: MediaConnection
  readonly sound: Pick<ViewSound, 'isAsked' | 'config' | 'frame'>
  readonly clock: Pick<SoundClock, 'begins' | 'arrived'>
  /** The page can talk, and the hub is asked whether the camera can. */
  readonly talk: boolean
  readonly camera: number
  /** The stream of the camera whose sound it is. */
  readonly profile: MediaQuality
  readonly intent: OpenIntent
  readonly events: SoundStreamEvents
  readonly now: () => number
}

export class SoundStream implements TalkStream {
  readonly connection: MediaConnection
  readonly intent: OpenIntent
  readonly startsRecorded = false
  openedAt: number | null = null
  /** The hub said that this person may talk through this camera. */
  canTalk = false
  soundWord: SoundWord = { isThere: null, isSent: null, reason: null }
  isOver = false
  /** Where its frames are placed. */
  readonly part: PicturePart
  private isSoundAsked = false
  private handle: MediaStreamHandle | null = null
  /** The one whose sound is taken. `null`: the hub named none yet. */
  private run: number | null = null
  private clock: Omit<LiveClock, 'part'> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly input: SoundStreamInput) {
    this.connection = input.connection
    this.intent = input.intent
    this.part = input.clock.begins()
  }

  get isOpened(): boolean {
    return this.openedAt !== null
  }

  get profile(): MediaQuality {
    return this.input.profile
  }

  /** Of its run. `null`: the hub named none yet. */
  get liveClock(): LiveClock | null {
    return this.clock === null ? null : { part: this.part, ...this.clock }
  }

  open(): void {
    const { connection, camera, profile, intent, talk } = this.input
    this.handle = connection.stream({
      // Nothing of it waits in the page for a picture.
      bufferMs: () => 0,
      events: {
        message: (message) => this.told(message),
        media: (header, payload) => this.media(header, payload),
        lost: (end) => this.fail({ kind: 'lost', end }),
      },
    })
    if (this.handle === null) {
      if (!connection.isOpen) return this.fail({ kind: 'lost', end: 'link' })
      return this.fail({
        kind: 'refused',
        refusal: { reason: 'busy', codec: null, retryAfterS: null },
      })
    }
    this.wait(SOUND_OPENED_MAX_MS, 'no answer')
    this.isSoundAsked = this.input.sound.isAsked
    this.handle.send({
      t: 'open',
      camera,
      start: { kind: 'live', intent },
      profile,
      accept: NO_CODECS,
      audio: this.isSoundAsked,
      talk,
      pictures: false,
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

  /** Asks for the sound, or not any more: before the answer to the `open` there is nobody to ask. */
  fitsSound(): void {
    const { isAsked } = this.input.sound
    if (this.isOver || this.soundWord.isThere !== true || isAsked === this.isSoundAsked) return
    this.isSoundAsked = isAsked
    this.handle?.send({ t: 'setAudio', on: isAsked })
  }

  close(): void {
    this.isOver = true
    this.stopWaiting()
    this.handle?.close()
  }

  private told(message: StreamMessage): void {
    const { events, now } = this.input
    switch (message.t) {
      case 'opened':
        this.openedAt = now()
        this.canTalk = message.talk
        this.stopWaiting()
        this.soundWord = { ...this.soundWord, isThere: message.audio }
        events.opened()
        events.sound()
        return this.fitsSound()
      case 'state': {
        const { state } = message
        if (state !== 'waking' && state !== 'converting') return
        if (!this.isOpened) this.wait(WAITING_MAX_MS, state)
        return events.waiting(state)
      }
      case 'run':
        this.run = message.run
        this.clock = { atMs: message.atMs, ptsBase: message.ptsBase, heard: [] }
        return
      case 'audio':
        this.hears(heardOf(this.soundWord, message))
        return this.fitsSound()
      case 'refused': {
        const { command, reason, codec, retryAfterS } = message
        if (command === 'setAudio') return this.hears({ ...this.soundWord, isSent: false, reason })
        if (command !== 'open') return
        return this.fail({
          kind: 'refused',
          refusal: { reason, codec: codec ?? null, retryAfterS: retryAfterS ?? null },
        })
      }
      case 'ended':
        return this.fail({ kind: 'ended', reason: message.reason })
      case 'talk.started':
      case 'talk.refused':
      case 'talk.ended':
      case 'talk.ack':
        return events.talk(message)
      default:
    }
  }

  private hears(word: SoundWord): void {
    this.soundWord = word
    this.input.events.sound()
  }

  private media({ kind, timeMs, run }: MediaHeader, payload: Uint8Array): void {
    if (this.isOver || (this.run !== null && run !== this.run)) return
    const { sound, clock } = this.input
    if (kind === 'audio-frame') {
      clock.arrived(this.part, timeMs)
      return sound.frame(this.part, timeMs, payload)
    }
    if (kind !== 'audio-config') return
    const config = decodeAudioConfig(payload)
    // The owner hears why there is no sound.
    if (!config.ok) return sound.config(this.part, null)
    sound.config(this.part, {
      ...config.value,
      specificConfig: config.value.specificConfig.slice(),
    })
  }

  private wait(ms: number, detail: string): void {
    this.stopWaiting()
    this.timer = setTimeout(() => this.fail({ kind: 'late', detail }), ms)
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
