/** One media source of sound, from the moment it is given to the element until the next one is. */
import { audioFragment, silentFrameOf } from '../fmp4'
import { AppendQueue } from './append-queue'
import { giveSource } from './element-source'
import type { MediaSourceChoice } from './media-source'
import type { SoundFrame, SoundSeries } from './sound-frames'
import { SoundTimeline } from './sound-timeline'
import { KEEP_BEHIND_S } from './steering'

const TRIM_OVER_S = 20

interface Placed {
  readonly series: SoundSeries
  readonly timeline: SoundTimeline
}

export class SoundRun {
  private readonly queue: AppendQueue
  private readonly listeners = new AbortController()
  private readonly takeBack: () => void
  private placed: Placed | null = null
  private fragments = 0

  constructor(
    private readonly audio: HTMLAudioElement,
    choice: MediaSourceChoice,
    changed: () => void,
    failed: (detail: string) => void,
  ) {
    const source = choice.create()
    this.queue = new AppendQueue(source, () => audio.currentTime, { changed, failed })
    const { signal } = this.listeners
    source.addEventListener('sourceopen', () => this.queue.pump(), { signal })
    audio.addEventListener('error', () => failed(`media ${audio.error?.code ?? 0}`), { signal })
    this.takeBack = giveSource(source, audio)
  }

  /** `null`: nothing was handed to it yet. */
  get series(): SoundSeries | null {
    return this.placed?.series ?? null
  }

  /** `null` before the first frame. */
  get timeline(): SoundTimeline | null {
    return this.placed?.timeline ?? null
  }

  start({ series, timeMs }: SoundFrame): void {
    this.placed = { series, timeline: new SoundTimeline(series.framing, timeMs) }
    this.queue.push({ mime: series.mime, data: series.init })
  }

  /** @param pictureMs what the picture is at now, when that is of the same stream. */
  add({ timeMs, payload }: SoundFrame, pictureMs?: number): void {
    if (this.placed === null) return
    this.fills(timeMs, pictureMs)
    this.append(this.placed.timeline.place(timeMs), payload)
  }

  addTwice(frame: SoundFrame, pictureMs?: number): void {
    this.add(frame, pictureMs)
    if (this.placed !== null) this.append(this.placed.timeline.again(), frame.payload)
  }

  trim(): void {
    const at = this.audio.currentTime
    const first = this.queue.ranges[0]
    if (first !== undefined && at - first.start > TRIM_OVER_S) {
      this.queue.trimBefore(at - KEEP_BEHIND_S)
    }
  }

  close(): void {
    this.listeners.abort()
    this.queue.close()
    this.takeBack()
  }

  private fills(timeMs: number, pictureMs: number | undefined): void {
    if (this.placed === null) return
    const { series, timeline } = this.placed
    const silence = silentFrameOf(series.framing)
    if (silence === null) return
    // The element has so much to play before it gets to what follows.
    const aheadMs = Math.max(0, timeline.endS - this.audio.currentTime) * 1000
    const fromMs = pictureMs === undefined ? undefined : pictureMs + aheadMs
    for (const at of timeline.fill(timeMs, fromMs)) this.append(at, silence)
  }

  private append(atSamples: number, payload: Uint8Array): void {
    if (this.placed === null) return
    this.fragments += 1
    const samples = this.placed.series.framing.samplesPerFrame
    this.queue.push({
      mime: null,
      data: audioFragment(this.fragments, { atSamples, samples, payload }),
    })
  }
}
