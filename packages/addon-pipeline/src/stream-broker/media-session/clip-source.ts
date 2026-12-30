import type { CamProfile, HubMessage, MediaStart } from '@dominevo/types'
import type { StreamEnd } from './media-stream.js'
import type {
  RecordedCommand,
  RecordedEvents,
  RecordedPlayer,
  RecordedPlayInput,
} from './recorded-source.js'

/** Which clip, and where in it, as a page names it. */
export type ClipStart = Extract<MediaStart, { kind: 'clip' }>

type ClipInfoSaid = Extract<HubMessage, { t: 'clipInfo' }>
/** What is known of a clip. */
export type ClipInfo = Pick<ClipInfoSaid, 'durationMs' | 'audio' | 'audioReason' | 'incomplete'>

/** The moments of a clip are ms from its first picture. */
export interface ClipEvents extends RecordedEvents {
  /** Said before the first picture, and again each time more is known. */
  info(info: ClipInfo): void
  /** The clip does not go on, and no command brings it back. */
  lost(end: Pick<StreamEnd, 'reason' | 'detail'>): void
}

export interface ClipPlayInput extends Omit<RecordedPlayInput, 'events'> {
  readonly clip: ClipStart
  readonly events: ClipEvents
}

/** One clip of one stream. Nothing is asked of its provider before `open`. */
export interface ClipPlayer extends RecordedPlayer {
  /** Asked before a command, which must not follow when there is a reason. `null`: it can be done. */
  cannot(command: RecordedCommand): string | null
}

/** The clips that providers keep, for one connection. */
export interface ClipViewer {
  /** The qualities of the camera, for the way to its live pictures. Never dials or wakes it. */
  profiles(deviceId: number): Promise<readonly CamProfile[]>
  /** `null`: as many clips are open as there may be. */
  play(input: ClipPlayInput): ClipPlayer | null
  close(): void
}
