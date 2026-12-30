import type { AudioConfig, HubMessage } from '@dominevo/types'

/** Why no sound is sent, in the words of the wire. */
export type SilenceReason = NonNullable<Extract<HubMessage, { t: 'audio' }>['reason']>

/** One AAC frame of a camera, for everyone who listens. */
export interface SoundFrame {
  /** Without a transport header. */
  readonly data: Uint8Array
  /** The same object for as long as it says the same. */
  readonly config: AudioConfig
  /** When its first sample was heard, on the monotonic clock of this node. */
  readonly heardAtMs: number
  readonly durationMs: number
}

export interface SoundListener {
  /** The broker of the stream this listener asked for stopped: a view ends there. */
  readonly onLost?: (detail: string) => void
  /**
   * It takes AAC-LC only: what a camera sends as AAC beyond that (HE-AAC, SBR, PS) comes to it
   * through the encoder, as another codec does.
   */
  readonly plainAac?: boolean
  onFrame(frame: SoundFrame): void
  /** None comes for now, and why. The next frame says that it is over. */
  onSilence(reason: SilenceReason): void
}

export interface SoundListening {
  /** Resolves once the source was asked: what it held is there, or it is known that it has none. */
  readonly ready: Promise<void>
  /** The latest frames, oldest first. */
  held(): readonly SoundFrame[]
  close(): void
}
