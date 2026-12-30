import type {
  AudioConfig,
  CamProfile,
  MediaAccept,
  MediaAutoState,
  MediaQuality,
} from '@dominevo/types'
import type { SilenceReason } from '../camera-sound/sound-frame.js'
import type { GopVideoCodec } from '../stream-broker/gop-attach/picture-head.js'
import type { SessionLog } from './line-budget.js'
import type { LinkProbe } from './link-probe.js'
import type { OpenRefusal, OpenRequest, ServedPicture } from './live-source.js'
import type { StreamCommand } from './media-stream.js'
import type { SessionClock } from './session-clock.js'

/** A recorded picture on its way to a page, placed by the moment it was recorded. */
export interface RecordedUnit {
  readonly data: Buffer
  readonly codec: GopVideoCodec
  readonly keyframe: boolean
  readonly epochMs: number
  /** The speed of the timeline, also while it is paused. */
  readonly rate: number
  /** `prime`: to be decoded only. `still`: to be shown and to stay. */
  readonly role: 'play' | 'prime' | 'still'
  /**
   * It does not follow the picture before it. `now`: what waits is not wanted any more. `in-turn`:
   * what waits leaves first, so that a slow link shows a drag at its own pace and not nothing.
   */
  readonly begins: 'now' | 'in-turn' | null
  /** The number of the command that this picture answers, when it begins a run. */
  readonly cmd?: number
}

/** One AAC frame of a recording, placed by the moment it was recorded. */
export interface RecordedSoundFrame {
  readonly data: Uint8Array
  readonly config: AudioConfig
  readonly epochMs: number
  readonly durationMs: number
}

/** The commands that move the pointer on the timeline, or change how it moves. */
export type RecordedCommand = Extract<
  StreamCommand,
  {
    t: 'seek' | 'scrubStart' | 'scrubTo' | 'scrubCommit' | 'setRate' | 'pause' | 'resume' | 'step'
  }
>

/** Whom a refusal answers; `open` for a stream that starts in a recording. */
export type RecordedAsk = 'open' | 'setProfile' | RecordedCommand['t']

/** What is shown, and with "Automatic" where that stands. */
export interface ServedRecording extends ServedPicture {
  readonly auto?: MediaAutoState
}

/** What "Automatic" goes by. */
export interface RecordedLink {
  readonly clock: SessionClock
  readonly probe: LinkProbe
  /** What the other streams of the connection need. */
  readonly othersKbps: () => number
  /** How long the reader has had to wait for the link, in all. */
  readonly heldMs: () => number
  /** What the recorded pictures take now, played in time. */
  readonly kbps: () => number
}

export interface RecordedEvents {
  unit(unit: RecordedUnit): void
  /** At normal speed only, in step with the pictures. */
  sound(frame: RecordedSoundFrame): void
  /** No sound comes for now, and why. `null`: there may be some again; the next frame says so. */
  silence(reason: SilenceReason | null): void
  /** The pictures since the last one belong to this position of the finger. */
  pushed(seq: number): void
  /** A promise: the page has enough, and the reader waits for it. */
  ready(): Promise<void> | null
  state(state: 'loading' | 'playing' | 'paused'): void
  /** Said before the first picture of that quality, and when "Automatic" has more to say of it. */
  served(picture: ServedRecording): void
  /** Nothing was recorded near `atMs`. */
  gap(atMs: number, nextAtMs: number | null, cmd?: number): void
  /** Played to the end of what there is. */
  ended(cmd?: number): void
  /** The pointer stays where it was. `cmd`: the number of the command that is answered. */
  refused(command: RecordedAsk, refusal: OpenRefusal, cmd?: number): void
}

export interface RecordedPlayInput {
  readonly stream: number
  readonly deviceId: number
  readonly profile: MediaQuality
  readonly accept: MediaAccept
  /** The page wants sound. */
  readonly sound: boolean
  readonly link: RecordedLink
  /** How large the page shows it. */
  readonly view?: OpenRequest['view']
  readonly logger: SessionLog
  readonly events: RecordedEvents
}

/** The timeline of one stream. Nothing is read before the first command. */
export interface RecordedPlayer {
  /** For a stream that starts here. */
  open(atMs: number): void
  /** `false`: it does not serve that. */
  command(command: RecordedCommand): boolean
  /** Reads around a position, and changes nothing. */
  warm(atMs: number): void
  setProfile(profile: MediaQuality): void
  /** The device answered about more codecs. */
  answered(accept: MediaAccept): void
  setSound(on: boolean): void
  /** What was read last has sound that can be given. Also `true` while nothing was read. */
  readonly hasSound: boolean
  /** The page has the pictures of this position, or they are given up. */
  settled(seq: number): void
  /** Stands still and reads nothing, until the next command. */
  stop(): void
  /** What the quality it stands at or goes to needs of the link, also before it is shown; 0: not known. */
  needsKbps(): number
  /** @returns what it did, for the line of its stream. */
  close(): Readonly<Record<string, unknown>>
}

/** The recordings, for one connection: its reads and its memory are shared by its streams. */
export interface RecordedViewer {
  /** The qualities of a camera. Never dials or wakes it. */
  profiles(deviceId: number): Promise<readonly CamProfile[]>
  play(input: RecordedPlayInput): RecordedPlayer
  close(): void
}
