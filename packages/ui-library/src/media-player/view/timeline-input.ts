/** What the timeline of a view needs of its stream, and of the view. */
import type { HubMessage } from '@dominevo/types/media-protocol'
import type { StreamCommand } from '../connection'
import type { LiveSink, PictureFeed, PicturePart } from '../sink'
import type { NextFrame } from './finger-pace'
import type { CameraStart, TimelineNews } from './timeline-news'

/** What the hub says of the stream that is shown. */
export type Said<T extends HubMessage['t']> = Omit<Extract<HubMessage, { t: T }>, 't' | 'stream'>

/** The stream of the view, as far as its timeline needs it. */
export interface TimelineStream {
  /** The hub answered its `open`. */
  readonly isOpened: boolean
  /** In a recording or a clip: it takes another position before it is open. */
  readonly startsRecorded: boolean
  readonly feed: Pick<PictureFeed, 'part'>
  send(command: StreamCommand): void
  /** The hub was never told of this codec. `known`: it was, on this stream. */
  answers(codec: string): 'yes' | 'no' | 'known'
}

export interface ArrivedPicture {
  readonly part: PicturePart
  readonly timeMs: number
  readonly burst: boolean
  readonly still: boolean
}

export interface ViewTimelineInput {
  readonly start: CameraStart
  readonly sink: () => Pick<LiveSink, 'plays' | 'recordingEnds' | 'bufferMs'> | null
  /** Whether the hub serves recordings. `null`: not known yet. */
  readonly isServed: () => boolean | null
  /** The stream there is cannot get there: another one, from `start`. */
  readonly reopens: () => void
  /** What belongs to a live picture only is over. */
  readonly leavesLive: () => void
  /** The live picture is on the screen again. */
  readonly isLiveAgain: () => void
  /** The way back to live was refused. */
  readonly staysRecorded: () => void
  /** A person asked for the live camera. */
  readonly asksForLive: () => void
  /** The chosen quality is not to be had: the one before goes on. */
  readonly profileRefused: () => void
  /** It should play, and stands for too long. */
  readonly isFrozen: () => void
  readonly tell: (news: TimelineNews) => void
  readonly now: () => number
  readonly nextFrame: NextFrame
}
