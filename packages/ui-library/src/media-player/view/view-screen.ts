/**
 * The player in the video element of a view. It is made when a stream needs it, and thrown away when it
 * broke, or when what it shows may not be seen any more.
 */
import {
  LiveSink,
  type LiveSinkEvents,
  type MediaSourceChoice,
  type PictureOrigin,
  type PicturePart,
} from '../sink'

export interface ViewScreenInput {
  readonly video: HTMLVideoElement
  /** `null`: this browser has no media source. */
  readonly choice: MediaSourceChoice | null
  readonly events: Omit<LiveSinkEvents, 'drawn'>
  /** @param isOfCamera else it is of a clip, also of one that was left. */
  readonly drawn: (picture: PictureOrigin, isOfCamera: boolean) => void
  /** Whether a recorded picture is of the camera. */
  readonly isOwn: (part: PicturePart) => boolean
  readonly now: () => number
}

export class ViewScreen {
  private current: LiveSink | null = null
  private isOfCamera = true

  constructor(private readonly input: ViewScreenInput) {}

  get sink(): LiveSink | null {
    return this.current
  }

  /** The one there is, or a new one. `null`: this browser cannot. */
  make(): LiveSink | null {
    const { video, choice, now } = this.input
    if (choice === null) return null
    const drawn = (picture: PictureOrigin): void => this.drawn(picture)
    this.current ??= new LiveSink(video, choice, { ...this.input.events, drawn }, now)
    return this.current
  }

  drop(): void {
    this.current?.close()
    this.current = null
  }

  /** When the camera took the picture that is shown, epoch ms. `null` also for one of a clip. */
  get shownCapturedAtMs(): number | null {
    return this.isOfCamera ? (this.current?.shownCapturedAtMs ?? null) : null
  }

  private drawn(picture: PictureOrigin): void {
    this.isOfCamera = picture.role === undefined || this.input.isOwn(picture.part)
    this.input.drawn(picture, this.isOfCamera)
  }
}
