/**
 * Pictures of the hub -> the picture on the screen. One video element, one media source and one
 * timeline for as long as the view lives; the streams that feed it come and go. A new stream is
 * collected beside the one that is shown and takes over when it has caught up, so a change of
 * quality or of connection never shows black.
 */
import type { VideoConfig } from '@dominevo/types/media-protocol'
import { videoFragment, videoInitSegment, videoMimeOf } from '../fmp4'
import { AppendQueue, type Segment } from './append-queue'
import { giveSource } from './element-source'
import type { MediaSourceChoice } from './media-source'
import type { PictureMoment } from './sound-sink'
import { type StandingPicture, StallWatch } from './stalls'
import { PictureHold } from './picture-hold'
import { steer } from './steering'
import { type PicturePart, SinkTimeline } from './timeline'
import { watchPictures } from './watch-pictures'

const TICK_MS = 250
/** A tick this long after the one before: the device slept, and the picture could not move. */
const SLEPT_MS = 3_000
/** `MediaError.MEDIA_ERR_DECODE`: the one error that says something of the codec. */
const DECODE_ERROR = 3
/** A stream that takes over is not collected without end. */
const COLLECTED_MAX = 1_500

export interface LivePicture {
  /** On the timeline of its stream. */
  readonly timeMs: number
  readonly keyframe: boolean
  /** A newer one waits behind it. */
  readonly burst: boolean
  /** When the camera took it, epoch ms. */
  readonly capturedAtMs: number | null
  readonly payload: Uint8Array
}

export interface PictureFeed {
  readonly id: number
  /** What its pictures belong to now. Another one from `restarts` on. */
  readonly part: PicturePart
  config(config: VideoConfig): void
  picture(picture: LivePicture): void
  /** Its source starts again: from a keyframe, with a burst. */
  restarts(): void
  close(): void
}

export interface LiveSinkEvents {
  /** The first picture of a feed is on the screen. */
  shown(feed: number): void
  /** The feed that is shown stands still for longer than it may. Again and again while it does. */
  stalled(feed: number, standing: StandingPicture): void
  /** Nothing more can be shown. `codec`: what the decoder broke on, `null` when it was not that. */
  failed(detail: string, codec: string | null): void
}

interface FeedState {
  readonly id: number
  part: PicturePart
  codec: VideoConfig | null
  /** The config changed since the last picture handed over. */
  isNewConfig: boolean
  needsKeyframe: boolean
  collected: LivePicture[]
  /** The first picture that no newer one waits behind was here. */
  isCaughtUp: boolean
  wasShown: boolean
}

export class LiveSink {
  private readonly source: MediaSource
  private readonly takeBack: () => void
  private readonly queue: AppendQueue
  private readonly timeline = new SinkTimeline()
  private readonly stalls = new StallWatch()
  private readonly tick: ReturnType<typeof setInterval>
  private readonly stopWatching: () => void
  private readonly listeners = new AbortController()
  private feeds: readonly FeedState[] = []
  private active: FeedState | null = null
  private lastFeed = 0
  private fragments = 0
  private takeoverAt: number | null = null
  private readonly hold = new PictureHold()
  /** The playhead was brought to the live edge since the last start of the pictures. */
  private isSettled = false
  private hasFailed = false
  private tickedAt: number
  private capturedAtMs: number | null = null
  private isClosed = false

  constructor(
    private readonly video: HTMLVideoElement,
    choice: MediaSourceChoice,
    private readonly events: LiveSinkEvents,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.tickedAt = now()
    this.source = choice.create()
    this.queue = new AppendQueue(this.source, () => video.currentTime, {
      changed: () => this.follow(),
      failed: (detail) => this.fail(detail),
    })
    const { signal } = this.listeners
    this.source.addEventListener('sourceopen', () => this.queue.pump(), { signal })
    video.addEventListener('error', () => this.videoFailed(video.error?.code ?? 0), { signal })
    this.takeBack = giveSource(this.source, video)
    this.stopWatching = watchPictures(video, (mediaSeconds) => this.onScreen(mediaSeconds))
    this.tick = setInterval(() => this.onTick(), TICK_MS)
  }

  /** The first feed is shown from its first picture; a later one takes over when it caught up. */
  feed(): PictureFeed {
    this.lastFeed += 1
    const state: FeedState = {
      id: this.lastFeed,
      part: { feed: this.lastFeed },
      codec: null,
      isNewConfig: false,
      needsKeyframe: true,
      collected: [],
      isCaughtUp: false,
      wasShown: false,
    }
    this.feeds = [...this.feeds, state]
    return {
      id: state.id,
      get part() {
        return state.part
      },
      config: (config) => {
        state.codec = config
        state.isNewConfig = true
      },
      picture: (picture) => this.take(state, picture),
      restarts: () => {
        state.part = { feed: state.id }
        state.needsKeyframe = true
        state.isCaughtUp = false
        state.collected = []
        if (state === this.active) this.isSettled = false
      },
      close: () => {
        this.feeds = this.feeds.filter((feed) => feed !== state)
        state.collected = []
      },
    }
  }

  /** The feed whose pictures are appended now. */
  get activeFeed(): number | null {
    return this.active?.id ?? null
  }

  /** Picture time that is here and was not shown. */
  get bufferMs(): number {
    const end = this.queue.ranges.at(-1)?.end
    return end === undefined ? 0 : Math.max(0, (end - this.video.currentTime) * 1000)
  }

  /** When the camera took the picture that is on the screen. */
  get shownCapturedAtMs(): number | null {
    return this.capturedAtMs
  }

  /**
   * Where the playhead is on the timeline of the stream that is on the screen, for the sound. `null`:
   * no picture yet, or the playhead is about to be brought to the newest one.
   */
  get moment(): PictureMoment | null {
    const { video } = this
    if (this.isClosed || !this.isSettled || video.seeking) return null
    const shown = this.timeline.timeAt(video.currentTime)
    return shown === null ? null : { ...shown, rate: video.playbackRate }
  }

  /**
   * The sound is so much too late for the picture: it is shown a little later, up to a limit. `null`:
   * there is no sound any more.
   */
  waitsForSound(ms: number | null): void {
    if (ms === null) return this.hold.letGo()
    if (this.isSettled) this.hold.moreBy(ms, this.bufferMs / 1000)
  }

  /** What stands between now and the picture is known: do not count it as a stall. */
  excuseStall(): void {
    this.stalls.excuse(this.now())
  }

  /** The page is back: go to the newest picture. */
  resume(): void {
    this.excuseStall()
    this.play()
    this.follow()
  }

  close(): void {
    if (this.isClosed) return
    this.isClosed = true
    clearInterval(this.tick)
    this.listeners.abort()
    this.stopWatching()
    this.queue.close()
    this.feeds = []
    this.takeBack()
  }

  private take(feed: FeedState, picture: LivePicture): void {
    if (this.isClosed || this.hasFailed || !this.feeds.includes(feed)) return
    if (feed.needsKeyframe && !picture.keyframe) return
    const opensFeed = feed.needsKeyframe
    feed.needsKeyframe = false
    if (!opensFeed && !picture.burst) feed.isCaughtUp = true
    if (feed === this.active || this.active === null) {
      this.active = feed
      return this.append(feed, [picture])
    }
    // An older stream than the one shown has nothing to say any more.
    if (feed.id < this.active.id) return
    // The payload belongs to the message it came in.
    feed.collected.push({ ...picture, payload: picture.payload.slice() })
    if (feed.isCaughtUp) this.takeOver(feed)
    else if (feed.collected.length > COLLECTED_MAX) {
      feed.collected = []
      feed.needsKeyframe = true
    }
  }

  private takeOver(feed: FeedState): void {
    this.active = feed
    this.isSettled = false
    this.takeoverAt = this.timeline.nextMs / 1000
    const pictures = feed.collected
    feed.collected = []
    this.append(feed, pictures)
  }

  private append(feed: FeedState, pictures: readonly LivePicture[]): void {
    const segments = pictures.flatMap((picture): Segment[] => {
      const config = this.configBefore(feed, picture)
      if (config === 'unusable') return []
      const { startMs, durationMs } = this.timeline.place({
        part: feed.part,
        timeMs: picture.timeMs,
        capturedAtMs: picture.capturedAtMs,
      })
      this.fragments += 1
      const { keyframe, payload } = picture
      const sample = { atMs: startMs, durationMs, keyframe, payload }
      const fragment = { mime: null, data: videoFragment(this.fragments, sample) }
      return config === null ? [fragment] : [config, fragment]
    })
    this.queue.push(...segments)
  }

  private configBefore(feed: FeedState, { keyframe }: LivePicture): Segment | 'unusable' | null {
    if (!feed.isNewConfig || !keyframe) return feed.codec === null ? 'unusable' : null
    const data = feed.codec === null ? null : videoInitSegment(feed.codec)
    if (feed.codec === null || data === null) {
      this.fail('no usable config')
      return 'unusable'
    }
    feed.isNewConfig = false
    return { mime: videoMimeOf(feed.codec.codecString), data }
  }

  private onScreen(mediaSeconds: number): void {
    const origin = this.timeline.originAt(mediaSeconds)
    this.stalls.shown(this.now())
    if (origin === null) return
    this.capturedAtMs = origin.capturedAtMs
    if (this.takeoverAt !== null && origin.part.feed === this.active?.id) this.takeoverAt = null
    const feed = this.feeds.find(({ id }) => id === origin.part.feed)
    if (feed === undefined || feed.wasShown) return
    feed.wasShown = true
    this.events.shown(feed.id)
    this.follow()
  }

  private follow(): void {
    if (this.isClosed || this.hasFailed) return
    const { video } = this
    const { ranges, isIdle } = this.queue
    const phase = this.phase(isIdle)
    // The old picture stays until all of the new one is here.
    const takeoverAt = isIdle ? this.takeoverAt : null
    const { targetS } = this.hold
    const steering = steer({ at: video.currentTime, ranges, phase, takeoverAt, targetS })
    const { seekTo, trimBefore } = steering
    const rate = phase === 'live' && seekTo === null ? this.heldRate(steering.rate) : steering.rate
    if (phase === 'caught-up') this.isSettled = true
    if (seekTo !== null) video.currentTime = seekTo
    if (video.playbackRate !== rate) video.playbackRate = rate
    if (trimBefore !== null) this.queue.trimBefore(trimBefore)
    if (video.paused) this.play()
  }

  private heldRate(rate: number): number {
    if (rate === 1) return this.hold.rate(this.now(), this.bufferMs / 1000)
    this.hold.interrupted()
    return rate
  }

  private phase(isIdle: boolean): 'opening' | 'catching-up' | 'caught-up' | 'live' {
    if (this.active?.wasShown !== true) return 'opening'
    if (this.isSettled) return 'live'
    return this.active.isCaughtUp && isIdle ? 'caught-up' : 'catching-up'
  }

  private onTick(): void {
    const hasSlept = this.now() - this.tickedAt > SLEPT_MS
    this.tickedAt = this.now()
    this.follow()
    if (this.hasFailed) return
    if (document.hidden || hasSlept) return this.excuseStall()
    const standing = this.stalls.check(this.now(), this.timeline.intervalMs)
    if (standing !== null && this.active !== null) this.events.stalled(this.active.id, standing)
  }

  private play(): void {
    // Refused while the page is hidden, or interrupted by the next call: the tick asks again.
    this.video.play().catch(() => undefined)
  }

  private videoFailed(code: number): void {
    const codec = code === DECODE_ERROR ? this.active?.codec?.codecString : undefined
    this.fail(`media ${code}`, codec ?? null)
  }

  private fail(detail: string, codec: string | null = null): void {
    if (this.isClosed || this.hasFailed) return
    // The last picture stays in the video element until the owner closes it.
    this.hasFailed = true
    this.queue.close()
    this.events.failed(detail, codec)
  }
}
