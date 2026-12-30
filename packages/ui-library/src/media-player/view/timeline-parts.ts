/** What the timeline of a view remembers of the hub, of a finger and of its own questions. */
import type { PicturePart } from '../sink'
import type { CameraStart, ScrubHint, TimelineState } from './timeline-news'

/** The pictures that are taken. */
export interface Run {
  readonly part: PicturePart
  readonly source: CameraStart['kind']
  readonly cmd: number | undefined
  /** It is what was asked for, and nothing the hub did by itself. */
  readonly isAnswer: boolean
  /** Of a recording: its first picture that is not only for the decoder was here. Live: it is drawn. */
  hasBegun: boolean
}

/** A command whose picture is not on the screen. */
export interface Awaited {
  /** `null`: the `open` of the stream, or the live picture the hub shows already. */
  readonly cmd: number | null
  /** As the person asked it. */
  readonly command: string
  /** The recording goes on from the picture on the screen: nobody sees it wait. */
  readonly isQuiet?: boolean
  /** The hub has reached it: whatever begins from now on is that, or later. */
  readonly isAnswered?: boolean
}

/** The recording as `goLive` found it, for a hub that says no to that. */
export interface LeftRecording {
  readonly isPaused: boolean
  readonly isStopped: boolean
  readonly hasEnded: boolean
  /** The hub looked for a picture: that it left the recording is then not told. */
  readonly isLooking: boolean
  /** It was on its way there. `null`: it was at the picture on the screen. */
  readonly goesTo: number | null
}

export interface RecordingNow extends Omit<LeftRecording, 'goesTo'> {
  readonly drag: Drag | null
  readonly awaited: Awaited | null
  /** Where the view was sent to. */
  readonly atMs: number
  /** The same, or the picture on the screen as the hub finds it again. */
  readonly position: number
}

export function leftOf({
  drag,
  awaited,
  atMs,
  position,
  ...recording
}: RecordingNow): LeftRecording {
  const isOnItsWay = awaited !== null && awaited.isQuiet !== true
  const at = drag?.atMs ?? (isOnItsWay ? atMs : null)
  // A drag and a change of speed have to end somewhere, too.
  const isBusy = drag !== null || awaited !== null
  return { ...recording, goesTo: at ?? (isBusy ? position : null) }
}

export interface Drag {
  readonly id: string | undefined
  atMs: number | null
  isDrawn: boolean
  /** The hub said that there is nothing to show, or that it cannot. It does not repeat that. */
  hasNothing: boolean
  readonly refused: Set<string>
}

export interface Finger {
  readonly atMs: number
  readonly hint: ScrubHint | undefined
}

export interface ViewFacts {
  readonly wants: CameraStart['kind']
  readonly hubShows: CameraStart['kind']
  readonly drag: Drag | null
  readonly awaited: Awaited | null
  /** A recorded picture is on the screen. */
  readonly hasPicture: boolean
  readonly isLiveDrawn: boolean
  readonly hasEnded: boolean
  readonly isPaused: boolean
  /** Also without a pause: after a gap or a refusal. */
  readonly stands: boolean
  readonly isMoving: boolean
}

/** What a person is told of the view. */
export function stateOf(view: ViewFacts): TimelineState {
  const { wants, hubShows, drag, awaited, hasPicture } = view
  if (wants === 'live') return awaited === null ? 'live' : 'loading'
  if (drag !== null) {
    if (hasPicture) return 'paused'
    if (drag.atMs !== null && !drag.hasNothing) return 'loading'
    if (hubShows === 'recorded') return 'paused'
    return drag.hasNothing || view.isLiveDrawn ? 'live' : 'loading'
  }
  if (awaited !== null && awaited.isQuiet !== true) {
    // It stood there before the stream was lost.
    const isSamePicture = awaited.cmd === null && view.isPaused && hasPicture
    return isSamePicture ? 'paused' : 'loading'
  }
  if (view.hasEnded) return 'ended'
  if (view.stands) return 'paused'
  return view.isMoving ? 'playing' : 'loading'
}
