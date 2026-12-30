/** What is used of an audio context, and no more: a test has one without a browser. */

export interface SoundBuffer {
  readonly duration: number
}

interface SoundLevel {
  setValueAtTime(value: number, atS: number): unknown
  linearRampToValueAtTime(value: number, atS: number): unknown
}

export interface SoundNode {
  connect(to: SoundNode): unknown
  /** @param from without it: from everything it is connected to. */
  disconnect(from?: SoundNode): void
}

export interface SoundGain extends SoundNode {
  readonly gain: SoundLevel
}

export interface SoundPiece extends SoundNode {
  buffer: SoundBuffer | null
  start(atS: number, offsetS: number, durationS: number): void
  stop(atS: number): void
  addEventListener(type: 'ended', listener: () => void): void
}

/** The same value for as long as it runs. */
export interface SoundStillness extends SoundNode {
  readonly offset: SoundLevel
  start(): void
  stop(): void
}

export interface SoundOutlet extends SoundNode {
  readonly stream: Pick<MediaStream, 'getAudioTracks'>
}

export interface SoundContext {
  /** `running`, `suspended`, `closed`, or `interrupted` where another app took the sound. */
  readonly state: string
  readonly currentTime: number
  readonly sampleRate: number
  decodeAudioData(data: ArrayBuffer): Promise<SoundBuffer>
  createGain(): SoundGain
  createBufferSource(): SoundPiece
  createConstantSource(): SoundStillness
  createMediaStreamDestination(): SoundOutlet
  resume(): Promise<void>
  close(): Promise<void>
  addEventListener(type: 'statechange', listener: () => void): void
}

/** The one of the browser. `null`: it has none that can give a track. */
export function makeSoundContext(): SoundContext | null {
  if (typeof AudioContext === 'undefined') return null
  if (!('createMediaStreamDestination' in AudioContext.prototype)) return null
  try {
    return new AudioContext()
  } catch {
    // A page may have only so many, and there is no other word for that.
    return null
  }
}
