/**
 * The player in the video element of a view. It is made when a stream needs it, and thrown away when it
 * broke, or when what it shows may not be seen any more.
 */
import { LiveSink, type LiveSinkEvents, type MediaSourceChoice } from '../sink'

export interface ViewScreenInput {
  readonly video: HTMLVideoElement
  /** `null`: this browser has no media source. */
  readonly choice: MediaSourceChoice | null
  readonly events: LiveSinkEvents
  readonly now: () => number
}

export class ViewScreen {
  private current: LiveSink | null = null

  constructor(private readonly input: ViewScreenInput) {}

  get sink(): LiveSink | null {
    return this.current
  }

  /** The one there is, or a new one. `null`: this browser cannot. */
  make(): LiveSink | null {
    const { video, choice, events, now } = this.input
    if (choice !== null) this.current ??= new LiveSink(video, choice, events, now)
    return this.current
  }

  drop(): void {
    this.current?.close()
    this.current = null
  }

  /** When the camera took the picture that is shown, epoch ms. */
  get shownCapturedAtMs(): number | null {
    return this.current?.shownCapturedAtMs ?? null
  }
}
