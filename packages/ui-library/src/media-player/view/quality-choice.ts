/**
 * The quality a person chose, and "Automatic" with it: what a hub is asked for, whether that is what
 * plays, and when it may be asked for again. A hub that decides by itself is told the size of the view.
 */
import type { MediaQuality, MediaViewSize } from '@dominevo/types/media-protocol'
import { type MediaConnection, RetryPace } from '../connection'
import { isTile, START_PROFILE } from './climb'
import type { ViewStream } from './view-stream'

/** A view that is turned or opened passes many sizes on the way. */
export const VIEW_STEADY_MS = 1_000

export const decidesItself = ({ features }: MediaConnection): boolean => features.includes('auto')

export interface QualityChoiceInput {
  readonly quality: MediaQuality
  readonly viewSize: () => MediaViewSize | null
  readonly random?: (() => number) | undefined
}

type Playing = Pick<ViewStream, 'connection' | 'profile' | 'view'>

export class QualityChoice {
  /** What the person chose, whatever plays. */
  quality: MediaQuality
  /**
   * It is not the one that plays, and the hub may be asked for it again after so long. `null`: it
   * plays, or this device cannot show it.
   */
  leastMs: number | null = null
  /** Of a quality the hub refuses. That the old picture plays meanwhile says nothing of it. */
  private readonly pace: RetryPace
  /** Until the size of the view counts as steady. */
  private steadyTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly input: QualityChoiceInput) {
    this.quality = input.quality
    this.pace = new RetryPace(input.random)
  }

  chosen(quality: MediaQuality): void {
    this.quality = quality
    this.leastMs = null
    this.pace.reset()
  }

  /** @param profile asked of the hub for the stream that is shown, or being opened to be. */
  isMissing(profile: MediaQuality, main: Playing | null): boolean {
    if (this.quality !== 'auto') return this.quality !== profile
    if (main === null || !decidesItself(main.connection)) return false
    return profile !== 'auto' || this.isOfOldSize(main)
  }

  /** The hub was told of a tile that is a large view now, or the other way round. */
  isOfOldSize(main: Playing | null): boolean {
    const size = this.input.viewSize()
    if (this.quality !== 'auto' || main?.profile !== 'auto' || size === null) return false
    return isTile(size) !== isTile(main.view)
  }

  /** What this hub is asked for: "Automatic" is its own where it can, and climbed here where not. */
  askedOn(connection: MediaConnection, profile: MediaQuality): MediaQuality {
    if (decidesItself(connection)) return this.quality === 'auto' ? 'auto' : profile
    return profile === 'auto' ? START_PROFILE : profile
  }

  /** On the same stream: a second one beside it would read the recording twice. */
  fitsRecording(main: ViewStream | null, profile: MediaQuality): void {
    if (main?.isOpened !== true) return
    const asked = this.askedOn(main.connection, profile)
    if (asked !== main.profile) main.setProfile(asked)
  }

  /** The hub shows live pictures again. @returns whether another quality was chosen on the way. */
  isLostOn(main: ViewStream, profile: MediaQuality): boolean {
    const { connection, liveProfile } = main
    main.profile = liveProfile
    if (this.askedOn(connection, profile) === liveProfile) return false
    this.leastMs = 0
    return true
  }

  /** @returns how long to wait before the hub is asked again; longer each time. */
  nextPause(leastMs: number): number {
    return this.pace.next(leastMs)
  }

  /** The view is drawn in another size. */
  resized(isSteady: () => void): void {
    this.close()
    this.steadyTimer = setTimeout(isSteady, VIEW_STEADY_MS)
  }

  close(): void {
    if (this.steadyTimer !== null) clearTimeout(this.steadyTimer)
  }
}
