/** What a view of recordings is asked, and what it says. */
import type { ClipAsked } from './clip-news'

/** What the hub has of the camera itself. */
export type CameraStart =
  | { readonly kind: 'live' }
  | { readonly kind: 'recorded'; readonly atMs: number }

/**
 * Where a view starts. One that starts in a recording or a clip never opens the live camera; the
 * provider of a clip may have to wake the one that keeps it.
 */
export type ViewStart = CameraStart | ({ readonly kind: 'clip' } & ClipAsked)

/** How the finger was read, and its speed in CSS px/s: for the log of the hub. */
export interface ScrubHint {
  readonly mode: 'fine' | 'coarse'
  readonly velocity: number
}

/** Positions are epoch ms. Each may be called at any time, also before the view is open, and none throws. */
export interface TimelineCommands {
  /** From live or from a recording. It always plays, also after a pause. */
  seek(atMs: number): void
  scrubStart(dragId?: string): void
  /** The newest one of a frame goes out. Without `scrubStart` before it, it is refused here. */
  scrubTo(atMs: number, hint?: ScrubHint): void
  /** Ends the drag there. It stands when the view was paused before, else it plays. */
  scrubCommit(atMs: number, dragId?: string): void
  /** Forward only, and never 0: standing still is `pause`. */
  setRate(rate: number): void
  pause(): void
  resume(): void
  /** Pauses, and goes one picture on or back. */
  step(dir: 1 | -1, stepId?: string): void
  goLive(): void
  /** Lets the hub read around a position. Without a stream: nothing. */
  warm(atMs: number): void
}

/**
 * What the view shows. `loading`: a position was asked for and no picture of it is there, or the
 * recording is waited for. `paused`: the picture stands; also after a gap, a refusal, and in a drag.
 */
export type TimelineState = 'live' | 'loading' | 'playing' | 'paused' | 'ended'

export type TimelineNews =
  /** Once per change. */
  | { readonly kind: 'state'; readonly state: TimelineState }
  /** The moment of the recorded picture on the screen: four a second while it plays, else each one. */
  | { readonly kind: 'position'; readonly atMs: number }
  /** No recording at `atMs`. `nextAtMs: null`: none after it either. The last picture stays. */
  | { readonly kind: 'gap'; readonly atMs: number; readonly nextAtMs: number | null }
  /** The first picture of this drag is on the screen. */
  | { readonly kind: 'scrub-drawn'; readonly dragId: string | null }
  /** Once per step. `false`: refused, overtaken by another command, or there is no picture there. */
  | { readonly kind: 'step'; readonly stepId: string | null; readonly isDrawn: boolean }
  /**
   * One command was not done, and the view and its picture stay. `reason`: the word of the hub, or
   * `command-unsupported` and `bad-request` for what the hub is not even asked. Once in a drag.
   */
  | { readonly kind: 'refused'; readonly command: string; readonly reason: string }

export type OnTimeline = (news: TimelineNews) => void
