import type { AudioConfig, DecodedAudioChunk } from '@dominevo/types'
import type { EncoderInput } from '../aac/aac-encoder-child.js'
import { withoutAdtsHeader } from '../aac/adts-reader.js'
import { aacLcConfig, declaredAacConfig, frameMs, isPlainAacLc } from '../aac/audio-config.js'

/** What the sound of a source is, as it is tapped. */
export type SoundTrack =
  /** Raw AAC frames, handed on as they are. */
  | {
      readonly kind: 'aac'
      readonly config: AudioConfig
      /** Set for more than AAC-LC: who takes plain AAC only gets it decoded, where it can be. */
      readonly beyondLc?: { readonly decodes: boolean }
    }
  /** One byte per sample, handed on as it is. */
  | {
      readonly kind: 'g711'
      readonly encoding: 'mulaw' | 'alaw'
      readonly sampleRate: number
      readonly channels: number
    }
  /** Something else, which the broker decodes while somebody listens. */
  | { readonly kind: 'decoded' }
  | { readonly kind: 'unsupported' }

interface DeclaredSound {
  /** Lower case, as the source names it. */
  readonly codec: string
  readonly sampleRate: number
  readonly channels: number
  /** AudioSpecificConfig, when the source declared one. */
  readonly extraData?: Uint8Array
  /** This broker has something that decodes. */
  readonly decodes: boolean
}

export function soundTrackOf(declared: DeclaredSound): SoundTrack {
  const { codec, sampleRate, channels, extraData, decodes } = declared
  if (codec === 'pcmu' || codec === 'pcma') {
    return { kind: 'g711', encoding: codec === 'pcmu' ? 'mulaw' : 'alaw', sampleRate, channels }
  }
  if (codec === 'aac') {
    const config =
      extraData === undefined ? aacLcConfig({ sampleRate, channels }) : declaredAacConfig(extraData)
    if (config !== null) {
      return isPlainAacLc(config)
        ? { kind: 'aac', config }
        : { kind: 'aac', config, beyondLc: { decodes } }
    }
  }
  return (codec === 'aac' || codec === 'opus') && decodes
    ? { kind: 'decoded' }
    : { kind: 'unsupported' }
}

/** Whether a source has sound to ask for. `unknown` until it was dialled once. */
export type SoundPresence = 'available' | 'no-track' | 'unsupported-codec' | 'unknown'

interface TappedSound {
  readonly data: Buffer
  readonly durationMs: number
  /** When the last sample of it was heard, as far as this node can tell: its arrival (monotonic). */
  readonly arrivedAtMs: number
}

export type SoundPacket =
  | (TappedSound & { readonly kind: 'aac'; readonly config: AudioConfig })
  | (TappedSound & { readonly kind: 'pcm'; readonly input: EncoderInput })

export interface SoundTapListener {
  /** It takes AAC-LC only: AAC beyond that comes to it decoded. */
  readonly plainAac?: boolean
  onPacket(packet: SoundPacket): void
  /** What the source has now, at once and at every change. */
  onPresence(presence: SoundPresence): void
  /** The broker stopped: nothing more comes from this tap. */
  onEnded(): void
}

export interface SoundTap {
  close(): void
}

/** The sound of one broker, for whoever sends it on. */
export interface TappableSound {
  readonly soundPresence: SoundPresence
  /** Told at every change, without asking for the sound. */
  watchSoundPresence(told: (presence: SoundPresence) => void): () => void
  /** Counts as demand. AAC that was held is handed over before this returns. */
  tapSound(listener: SoundTapListener): SoundTap
}

/** One listener, for the list of what holds a source open. */
interface SoundHolder {
  readonly id: string
  readonly since: number
}

/** Of AAC only: a view that opens starts with the sound of its first picture (planning#1368). */
const HELD_MAX_MS = 10_000
const HELD_MAX_BYTES = 256 * 1024
/** A source with pictures that does not name its sound for this long has none. */
const NAMES_SOUND_WITHIN_MS = 500

/**
 * The compressed sound of one broker (planning#1368). It decodes nothing: with nobody listening it
 * costs the copy of the AAC that is held, and nothing at all for another codec.
 */
export class SoundTaps implements TappableSound {
  private readonly listeners = new Map<SoundTapListener, SoundHolder>()
  private readonly watchers = new Set<(presence: SoundPresence) => void>()
  /** `undefined`: not known yet; `null`: the source has none. */
  private track: SoundTrack | null | undefined = undefined
  private firstPictureAt: number | null = null
  private muted = false
  private held: readonly SoundPacket[] = []
  private heldBytes = 0
  private ended = false
  private taps = 0

  /** @param onDemand called when the first listener came or the last one left. */
  constructor(private readonly onDemand: () => void) {}

  get listening(): number {
    return this.listeners.size
  }

  get holders(): readonly SoundHolder[] {
    return [...this.listeners.values()]
  }

  /** The broker has to decode for a listener. */
  get wantsDecoded(): boolean {
    return [...this.listeners.keys()].some((listener) => this.takesDecoded(listener))
  }

  get soundPresence(): SoundPresence {
    if (this.track === undefined) return 'unknown'
    if (this.muted || this.track === null) return 'no-track'
    return this.track.kind === 'unsupported' ? 'unsupported-codec' : 'available'
  }

  setTrack(track: SoundTrack | null): void {
    this.change(() => {
      this.track = track
      if (track?.kind !== 'aac') this.forgetHeld()
    })
  }

  /** The operator's mute (D83): as if the camera had no sound. */
  setMuted(muted: boolean): void {
    this.change(() => {
      this.muted = muted
      if (muted) this.forgetHeld()
    })
  }

  /** For the sources that never say that they have no sound. */
  sawPicture(now: number): void {
    if (this.track !== undefined) return
    this.firstPictureAt ??= now
    if (now - this.firstPictureAt >= NAMES_SOUND_WITHIN_MS) this.setTrack(null)
  }

  /** The units of ONE packet of the source: they were heard one after the other, the last one now. */
  push(units: readonly Uint8Array[], now: number): void {
    const { track } = this
    if (this.muted || track === null || track === undefined) return
    if (track.kind === 'aac') {
      const durationMs = frameMs(track.config)
      units.forEach((unit, index) => {
        const arrivedAtMs = now - (units.length - 1 - index) * durationMs
        // A copy: the packet it came in is used again.
        const data = Buffer.from(withoutAdtsHeader(unit))
        const packet = { kind: 'aac', data, config: track.config, durationMs, arrivedAtMs } as const
        this.hold(packet)
        this.hand(packet)
      })
    } else if (track.kind === 'g711' && this.listeners.size > 0) {
      const { encoding, sampleRate, channels } = track
      for (const unit of units) {
        this.hand({
          kind: 'pcm',
          data: Buffer.from(unit),
          input: { encoding, sampleRate, channels },
          durationMs: (unit.byteLength / channels / sampleRate) * 1000,
          arrivedAtMs: now,
        })
      }
    }
  }

  pushDecoded({ data, sampleRate, channels }: DecodedAudioChunk, now: number): void {
    if (this.muted || !this.wantsDecoded) return
    const samples = data.byteLength / Float32Array.BYTES_PER_ELEMENT / channels
    this.handDecoded({
      kind: 'pcm',
      data: Buffer.from(data),
      input: { encoding: 'f32le', sampleRate, channels },
      durationMs: (samples / sampleRate) * 1000,
      arrivedAtMs: now,
    })
  }

  watchSoundPresence(told: (presence: SoundPresence) => void): () => void {
    this.watchers.add(told)
    return () => this.watchers.delete(told)
  }

  tapSound(listener: SoundTapListener): SoundTap {
    if (this.ended) {
      listener.onEnded()
      return { close: () => {} }
    }
    this.taps += 1
    this.listeners.set(listener, { id: `sound:${String(this.taps)}`, since: Date.now() })
    listener.onPresence(this.presenceFor(listener))
    for (const packet of this.held) {
      if (!this.takesDecoded(listener) && !this.cannotTake(listener)) listener.onPacket(packet)
    }
    this.onDemand()
    return {
      close: () => {
        if (this.listeners.delete(listener)) this.onDemand()
      },
    }
  }

  end(): void {
    this.ended = true
    const listeners = [...this.listeners.keys()]
    this.listeners.clear()
    this.watchers.clear()
    this.forgetHeld()
    for (const listener of listeners) listener.onEnded()
  }

  private change(apply: () => void): void {
    const before = this.soundPresence
    apply()
    const presence = this.soundPresence
    if (presence === before) return
    for (const listener of [...this.listeners.keys()]) {
      listener.onPresence(this.presenceFor(listener))
    }
    for (const told of [...this.watchers]) told(presence)
  }

  /** The source's own AAC is not for who takes plain AAC only, when it is more than that. */
  private isBeyond({ plainAac }: SoundTapListener): boolean {
    return plainAac === true && this.track?.kind === 'aac' && this.track.beyondLc !== undefined
  }

  private takesDecoded(listener: SoundTapListener): boolean {
    if (this.track?.kind === 'decoded') return true
    return this.isBeyond(listener) && !this.cannotTake(listener)
  }

  private cannotTake(listener: SoundTapListener): boolean {
    return (
      this.isBeyond(listener) &&
      this.track?.kind === 'aac' &&
      this.track.beyondLc?.decodes === false
    )
  }

  private presenceFor(listener: SoundTapListener): SoundPresence {
    const presence = this.soundPresence
    return presence === 'available' && this.cannotTake(listener) ? 'unsupported-codec' : presence
  }

  private hand(packet: SoundPacket): void {
    for (const listener of [...this.listeners.keys()]) {
      if (!this.isBeyond(listener)) listener.onPacket(packet)
    }
  }

  private handDecoded(packet: SoundPacket): void {
    for (const listener of [...this.listeners.keys()]) {
      if (this.takesDecoded(listener)) listener.onPacket(packet)
    }
  }

  private hold(packet: SoundPacket): void {
    const from = packet.arrivedAtMs - HELD_MAX_MS
    let bytes = this.heldBytes + packet.data.byteLength
    let first = 0
    for (const old of this.held) {
      if (old.arrivedAtMs >= from && bytes <= HELD_MAX_BYTES) break
      bytes -= old.data.byteLength
      first += 1
    }
    this.held = [...this.held.slice(first), packet]
    this.heldBytes = bytes
  }

  private forgetHeld(): void {
    this.held = []
    this.heldBytes = 0
  }
}
