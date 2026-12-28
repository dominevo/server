/**
 * Who may wake a camera that sleeps on its battery: a person, once for each thing they do, and for a
 * short time after it. Every `open` of a view asks here for its intent, so whatever the view does by
 * itself never wakes one.
 */
import type { MediaConnection } from '../connection'
import { WAITING_MAX_MS } from './view-stream'

/** `play`: a sleeping camera is woken. `glance`: it answers that it sleeps. Else they are the same. */
export type OpenIntent = 'play' | 'glance'

/** The hub was heard so short a time ago that what is sent now arrives. */
const PROVEN_MS = 2_000
/** Between two looks at a camera that is waking up. */
export const WAKING_ASK_MS = 2_000

/** After what a person did. Long enough for a slow connection; later they do not wait for it any more. */
export const WAKE_MAX_MS = 30_000

export class WakePass {
  /** When the person did what was not used yet. */
  private askedAt: number | null = null
  /** The hub said then that it wakes the camera, and no picture was shown since. */
  private wokenAt: number | null = null

  constructor(private readonly now: () => number) {}

  /** A person did something: opened the view, tapped, chose a quality. */
  asked(): void {
    this.askedAt = this.now()
    this.wokenAt = null
  }

  /**
   * Of the `open` that is sent now. On a connection that may be dead it is a `glance`: a camera that is
   * awake gives its picture, one that sleeps says so.
   */
  intentOn({ heardAt }: Pick<MediaConnection, 'heardAt'>): OpenIntent {
    return this.isUnused && this.now() - heardAt <= PROVEN_MS ? 'play' : 'glance'
  }

  /** The hub wakes the camera: that was the one time. A refusal before it costs nothing. */
  waking(): void {
    this.askedAt = null
    this.wokenAt = this.now()
  }

  /** The hub opened a stream: the camera is awake. */
  opened(): void {
    this.askedAt = null
  }

  /** The person's own was not used yet, and they did it a short time ago. */
  get isUnused(): boolean {
    return this.askedAt !== null && this.now() - this.askedAt <= WAKE_MAX_MS
  }

  /** The camera is on its way up. */
  get isWaking(): boolean {
    return this.wokenAt !== null && this.now() - this.wokenAt < WAITING_MAX_MS
  }

  /** The page is away, or the chosen quality was refused: what follows is nobody's action. */
  lapse(): void {
    this.askedAt = null
  }

  /** The person has their picture. */
  satisfied(): void {
    this.askedAt = null
    this.wokenAt = null
  }
}
