/** A browser that plays: the playhead moves as far as there are pictures, and each one is drawn once. */
import type { FakeScreen } from '../../sink/__tests__/fake-media'

const FRAME_MS = 40

export class PlayingScreen {
  /** When the last picture that differs from the one before it was drawn. */
  drawnAt: number = -Infinity
  private last: number | null = null

  constructor(
    private readonly screen: FakeScreen,
    /** Lets the world go on for so long. */
    private readonly pass: (ms: number) => Promise<void>,
  ) {}

  async run(ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= FRAME_MS) {
      await this.pass(Math.min(left, FRAME_MS))
      this.moves()
    }
  }

  private moves(): void {
    const { video, source } = this.screen
    const { buffer } = source()
    if (buffer === null) return
    const at = video.currentTime * 1000
    const { entries } = buffer
    const shows = (ms: number) => entries.findLast(({ start, end }) => start <= ms + 1 && ms < end)
    const next = at + FRAME_MS * video.playbackRate
    // It stands at the last picture before a hole.
    if (!video.paused && shows(at) !== undefined) {
      video.currentTime = (shows(next) === undefined ? (shows(at)?.end ?? at) - 0.5 : next) / 1000
    }
    const shown = shows(video.currentTime * 1000)
    if (shown === undefined || shown.start === this.last) return
    this.last = shown.start
    this.drawnAt = performance.now()
    this.screen.draw()
  }
}
