/** What a view is asked of a clip that a provider keeps, and what it says of one. */
import type { HubMessage, MediaRefusalWord } from '@dominevo/types/media-protocol'
import type { LinkFailure } from '../connection'
import type { SystemLimit } from './reasons'
import type { ScrubHint } from './timeline-news'

/** A clip on the camera itself, or on another home hub. One of `analytics` is a recording. */
export interface ClipAsked {
  readonly clipId: string
  /** The addon that keeps it. */
  readonly provider: string
  /** Whose clip it is. Default: the camera of the view. */
  readonly camera?: number
  /** Where it begins, in ms from its first picture. Default: 0. */
  readonly offsetMs?: number
}

/**
 * Positions are ms from the first picture of the clip, never epoch ms. All but `open` are of the clip
 * that is shown, also before it is open; without one they are refused with `no-clip`. None throws.
 */
export interface ClipCommands {
  /**
   * From anywhere, also from the same clip. It may wake a camera that sleeps, so nothing else ever
   * opens one: call it for a press.
   */
  open(clip: ClipAsked): void
  /** It always plays, also after a pause. */
  seek(offsetMs: number): void
  scrubStart(dragId?: string): void
  scrubTo(offsetMs: number, hint?: ScrubHint): void
  scrubCommit(offsetMs: number, dragId?: string): void
  /** One that is too fast is played at the fastest there is: `rate` in the news says which that was. */
  setRate(rate: number): void
  pause(): void
  resume(): void
  step(dir: 1 | -1, stepId?: string): void
}

/**
 * `opening`: no picture of it was here yet, which may take 45 s. `loading`: another position is waited
 * for. `ended`: its last picture stands, and the clip is still open.
 */
export type ClipState = 'opening' | 'loading' | 'playing' | 'paused' | 'ended'

type SaidOfClip = Extract<HubMessage, { t: 'clipInfo' }>

/**
 * What is missing of a clip. `stream-short`: the camera sent less of it than its list says there is, so
 * it ends early. `stream-empty`: it sent no picture at all. `other`: something else, which this player
 * does not know.
 */
export type ClipIncomplete = 'stream-short' | 'stream-empty' | 'other'

/**
 * What a clip allows. A field that is not there: the hub is an older one and does not say, so it shows
 * only when it is asked. What is not allowed is refused with `command-unsupported`.
 */
export interface ClipAllows {
  /**
   * It can be sent back anywhere, and played again after its end. `false`: only as far back as the hub
   * still has it. That is some seconds, how many only the hub knows, and a position before that is refused.
   */
  readonly seekBack?: boolean
  /** Pictures follow a finger: `scrubStart` and `scrubTo`. */
  readonly drag?: boolean
  /** Its speeds, the slowest first. A faster one than the last is played at the last. */
  readonly rates?: readonly number[]
}

/** `durationMs` is `null` until it is known. `incomplete` is `null` while nothing is known to be missing. */
export interface ClipInfo
  extends Pick<SaidOfClip, 'durationMs' | 'audio' | 'audioReason'>,
    ClipAllows {
  readonly incomplete: ClipIncomplete | null
}

/** Why a clip is over. Any other word is the refusal of the hub. */
export type ClipEnd =
  /** The page went on to something else. */
  | 'left'
  /** Of `analytics`: play it with `timeline`. */
  | 'is-a-recording'
  /** The view was opened without a person: `isAsked` is `false`. */
  | 'not-asked'
  /** The page was away before the hub was asked. */
  | 'page-hidden'
  /** This system cannot play it. The view is handed over next, and says nothing more. */
  | SystemLimit
  | LinkFailure
  | 'connection-lost'
  /** Nothing came for longer than the hub itself waits. */
  | 'no-picture'
  | 'source-lost'
  | 'failed'
  /** It should have played, and stood. */
  | 'frozen'
  | 'buffer-error'
  | MediaRefusalWord

export interface ClipOver {
  readonly reason: ClipEnd
  /** For the log. */
  readonly detail: string | null
  /** Where it stood, or was sent to: what a page opens it again with. */
  readonly offsetMs: number
  /** Another `open` would end the same. */
  readonly isFinal: boolean
}

export type ClipNews =
  /** Once per change. */
  | { readonly kind: 'state'; readonly state: ClipState }
  | ({ readonly kind: 'info' } & ClipInfo)
  /** Of the picture on the screen: four a second while it plays, else each one. */
  | { readonly kind: 'position'; readonly offsetMs: number }
  /** How fast it plays from here on: when that changes, and when it is less than was asked. */
  | { readonly kind: 'rate'; readonly rate: number }
  /** The first picture of this drag is on the screen. */
  | { readonly kind: 'scrub-drawn'; readonly dragId: string | null }
  | { readonly kind: 'step'; readonly stepId: string | null; readonly isDrawn: boolean }
  /**
   * One command was not done. `command-unsupported`: not with this clip, or not to this place, and it
   * goes on as before. `busy`: somebody else has the camera. The clip stands at its last picture; the
   * next position, or `resume` for the same one, tries again and plays.
   */
  | { readonly kind: 'refused'; readonly command: string; readonly reason: string }
  /** The last word of a clip, once, unless the page closed the view. Its last picture stays, unless the
   * right to see it is gone. The view says `error` after it, or nothing when the page has gone on by then. */
  | ({ readonly kind: 'over' } & ClipOver)

export type OnClip = (news: ClipNews) => void
