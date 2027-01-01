/**
 * Pictures of the hub -> the picture on the screen. One video element, one media source and one
 * timeline for as long as the view lives; the streams that feed it come and go. A new stream is
 * collected beside the one that is shown and takes over when it has caught up, so a change of
 * quality or of connection never shows black.
 */
import type { VideoConfig } from '@dominevo/types/media-protocol'
import { isSameVideoConfig, videoFragment, videoInitSegment, videoMimeOf } from '../fmp4'
import { AppendQueue, type Segment } from './append-queue'
import { giveSource } from './element-source'
import { LineLateness, type LineTally } from './line-lateness'
import type { MediaSourceChoice } from './media-source'
import type { PictureMoment } from './sound-sink'
import { type StandingPicture, StallWatch } from './stalls'
import { PictureHold } from './picture-hold'
import { type Joins, RecordedPlayhead } from './recorded-playhead'
import { KEEP_BEHIND_S, steer, TRIM_OVER_S } from './steering'
import {
  type PictureOrigin,
  type PicturePart,
  type PlacedPicture,
  type RecordedRole,
  SinkTimeline,
} from './timeline'
import { watchPictures } from './watch-pictures'

const TICK_MS = 250
/** A tick this long after the one before: the device slept, and the picture could not move. */
const SLEPT_MS = 3_000
/** `MediaError.MEDIA_ERR_DECODE`: the one error that says something of the codec. */
const DECODE_ERROR = 3
/** A stream that takes over is not collected without end. */
const COLLECTED_MAX = 1_500
/**
 * A source that starts again sends the last seconds once more. For so long the picture that stands
 * meanwhile is no stall, as long as those pictures arrive.
 */
const RESTART_EXCUSED_MS = 3_000

export interface LivePicture {
  /** On the timeline of its stream. */
  readonly timeMs: number
  readonly keyframe: boolean
  /** A newer one waits behind it. */
  readonly burst: boolean
  /** When the camera took it, epoch ms. */
  readonly capturedAtMs: number | null
  readonly payload: Uint8Array
  /** Of a recording: it stands, and nothing plays from it. */
  readonly still?: boolean
  /** Of a recording: the playhead goes there. */
  readonly isTarget?: boolean
}

/** With the config it came with: one that is collected may be followed by another. */
interface ArrivedPicture extends LivePicture {
  readonly config: VideoConfig | null
}

export interface PictureFeed {
  readonly id: number
  /** What its pictures belong to now. Another one from `restarts` on. */
  readonly part: PicturePart
  config(config: VideoConfig): void
  picture(picture: LivePicture): void
  /** Its source starts again: from a keyframe, with a burst. */
  restarts(): void
  /** Pictures of a recording follow, from a keyframe. What is on the screen stays until its target. */
  records(joins: Joins): void
  close(): void
}

/** What the line did, and what the playhead gives for it. */
export interface LineDelay extends LineTally {
  /** So much further behind the newest picture than usual it is kept now. */
  readonly heldMs: number
}

export interface LiveSinkEvents {
  /** The first picture of a feed is on the screen. */
  shown(feed: number): void
  /** The feed that is shown stands still for longer than it may. Again and again while it does. */
  stalled(feed: number, standing: StandingPicture): void
  /** Nothing more can be shown. `codec`: what the decoder broke on, `null` when it was not that. */
  failed(detail: string, codec: string | null): void
  /** A picture of this codec was drawn. */
  played?(codec: string): void
  /** Each picture that is drawn, but those nobody was meant to see. */
  drawn?(picture: PictureOrigin): void
}

interface FeedState {
  readonly id: number
  part: PicturePart
  codec: VideoConfig | null
  needsKeyframe: boolean
  collected: ArrivedPicture[]
  /** The first picture that no newer one waits behind was here. */
  isCaughtUp: boolean
  wasShown: boolean
  /** Its pictures are of a recording. */
  recorded: Joins | null
  /**
   * Its source started again, or it is back from a recording: what is on the screen stays until the
   * new pictures have caught up. Shown as they arrive they would be the last seconds once more.
   */
  isReturning: boolean
  /** When its source started again under the picture that is shown. */
  restartedAt: number | null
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
  /** From where on the timeline the pictures are of which codec, the one on the screen first. */
  private codecs: readonly { readonly fromMs: number; readonly codec: string }[] = []
  private lastFeed = 0
  /** What the decoder was last given: told again it is nothing new. */
  private given: VideoConfig | null = null
  private fragments = 0
  private takeoverAt: number | null = null
  private readonly hold = new PictureHold()
  private readonly lateness = new LineLateness()
  /** The playhead was brought to the live edge since the last start of the pictures. */
  private isSettled = false
  private hasFailed = false
  private tickedAt: number
  private capturedAtMs: number | null = null
  /** While a recording is shown, or about to be. It takes the place of the steering. */
  private recording: RecordedPlayhead | null = null
  private recordedPart: PicturePart | null = null
  private isRecordingPlaying = false
  private lookAgain: ReturnType<typeof setTimeout> | null = null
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
    for (const event of ['seeked', 'waiting']) {
      video.addEventListener(event, () => (this.recording === null ? null : this.follow()), {
        signal,
      })
    }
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
      needsKeyframe: true,
      collected: [],
      isCaughtUp: false,
      wasShown: false,
      recorded: null,
      isReturning: false,
      restartedAt: null,
    }
    this.feeds = [...this.feeds, state]
    return {
      id: state.id,
      get part() {
        return state.part
      },
      config: (config) => {
        state.codec = config
      },
      picture: (picture) => this.take(state, picture),
      restarts: () => {
        state.part = { feed: state.id }
        state.needsKeyframe = true
        state.isCaughtUp = false
        state.collected = []
        state.recorded = null
        if (state !== this.active) return
        this.isSettled = false
        state.isReturning = true
        state.restartedAt = this.now()
        this.excuseStall()
      },
      records: (joins) => {
        state.part = { feed: state.id }
        state.needsKeyframe = true
        state.isCaughtUp = false
        state.collected = []
        state.recorded = joins
        state.isReturning = false
        state.restartedAt = null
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

  get lineDelay(): LineDelay {
    return { ...this.lateness.tally, heldMs: this.hold.holdsMs }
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
    const isKnown = this.isSettled || this.recording?.isAtRecording === true
    if (this.isClosed || !isKnown || video.seeking) return null
    const shown = this.timeline.timeAt(video.currentTime)
    if (shown === null) return null
    const { playbackRate: rate } = video
    return this.recording === null ? { ...shown, rate } : { ...shown, rate, isRecorded: true }
  }

  /**
   * The sound is so much too late for the picture: it is shown a little later, up to a limit. `null`:
   * there is no sound any more.
   */
  waitsForSound(ms: number | null): void {
    if (ms === null) return this.hold.letGo()
    if (this.isSettled && this.recording === null) this.hold.moreBy(ms, this.bufferMs / 1000)
  }

  /** The pictures of a recording move, or the one that is shown stands. */
  plays(isPlaying: boolean): void {
    this.isRecordingPlaying = isPlaying
    this.recording?.plays(isPlaying)
    if (this.recording !== null) this.follow()
  }

  /** The recording has no picture after those that are here. */
  recordingEnds(): void {
    this.recording?.ends()
    if (this.recording !== null) this.follow()
  }

  /** What stands between now and the picture is known: do not count it as a stall. */
  excuseStall(): void {
    this.stalls.excuse(this.now())
  }

  /** The page is back: go to the newest picture. */
  resume(): void {
    this.excuseStall()
    this.lateness.forget()
    if (this.recording === null) this.play()
    this.follow()
  }

  close(): void {
    if (this.isClosed) return
    this.isClosed = true
    clearInterval(this.tick)
    if (this.lookAgain !== null) clearTimeout(this.lookAgain)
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
    // Behind the picture that was asked for in a recording there may be none.
    if ((!opensFeed || feed.recorded !== null) && !picture.burst) feed.isCaughtUp = true
    if ((feed === this.active && !feed.isReturning) || this.active === null) {
      this.active = feed
      this.arrives(feed, picture)
      return this.append(feed, [{ ...picture, config: feed.codec }])
    }
    // An older stream than the one shown has nothing to say any more.
    if (feed.id < this.active.id) return
    // The payload belongs to the message it came in.
    feed.collected.push({ ...picture, config: feed.codec, payload: picture.payload.slice() })
    if (this.isExcused(feed)) this.excuseStall()
    if (feed.isCaughtUp) this.takeOver(feed)
    else if (feed.collected.length > COLLECTED_MAX) {
      feed.collected = []
      feed.needsKeyframe = true
    }
  }

  /** The pictures of a source that started again are on their way: the one that stands may. */
  private isExcused({ restartedAt }: FeedState): boolean {
    return restartedAt !== null && this.now() - restartedAt < RESTART_EXCUSED_MS
  }

  /** A picture of now, of the stream that is shown: when it comes says how the line is. */
  private arrives({ part, recorded, isCaughtUp }: FeedState, { burst, timeMs }: LivePicture): void {
    if (recorded !== null || burst || !isCaughtUp || document.hidden) return
    const now = this.now()
    const isOver = this.lateness.arrived(now, part, timeMs)
    this.hold.lineNeeds(this.lateness.neededMs(now))
    if (isOver) this.hold.bunchOver(this.timeline.nextMs / 1000 - this.video.currentTime)
  }

  private takeOver(feed: FeedState): void {
    this.active = feed
    this.isSettled = false
    feed.isReturning = false
    feed.restartedAt = null
    if (feed.recorded === null) this.recording = null
    this.takeoverAt = feed.recorded === null ? this.timeline.nextMs / 1000 : null
    const pictures = feed.collected
    feed.collected = []
    this.append(feed, pictures)
  }

  private append(feed: FeedState, pictures: readonly ArrivedPicture[]): void {
    const segments = pictures.flatMap((picture): Segment[] => {
      const config = this.configBefore(picture)
      if (config === 'unusable') return []
      const { startMs, durationMs } = this.placeOf(feed, picture)
      if (config !== null) this.codecBegins(startMs, picture.config?.codecString)
      this.fragments += 1
      const { keyframe, payload } = picture
      const sample = { atMs: startMs, durationMs, keyframe, payload }
      const fragment = { mime: null, data: videoFragment(this.fragments, sample) }
      return config === null ? [fragment] : [config, fragment]
    })
    this.queue.push(...segments)
  }

  private codecBegins(fromMs: number, codec: string | undefined): void {
    if (codec === undefined || codec === this.codecs.at(-1)?.codec) return
    this.codecs = [...this.codecs, { fromMs, codec }]
  }

  /** Tells of the codec of the picture at this time. What lies before it is not drawn again. */
  private tellsPlayed(mediaMs: number): void {
    // Half a picture time of a browser's rounding.
    const at = this.codecs.findLastIndex(({ fromMs }) => fromMs <= mediaMs + 1.5)
    const found = this.codecs[at]
    if (found === undefined) return
    this.codecs = this.codecs.slice(at)
    this.events.played?.(found.codec)
  }

  private placeOf({ part, recorded }: FeedState, picture: LivePicture): PlacedPicture {
    const { timeMs, capturedAtMs, isTarget = false } = picture
    if (recorded === null) return this.timeline.place({ part, timeMs, capturedAtMs })
    if (this.recordedPart !== part) this.beginsRecording(part)
    const role = roleOf(picture)
    const placed = this.timeline.place({ part, timeMs, capturedAtMs, role })
    if (isTarget) {
      // Not at its edge, where the browser may show the one before it.
      const atS = (placed.startMs + Math.min(10, placed.durationMs / 2)) / 1000
      this.recording?.goesTo({ atS, joins: recorded })
    }
    return placed
  }

  private beginsRecording(part: PicturePart): void {
    this.recordedPart = part
    this.takeoverAt = null
    this.timeline.leavesHole()
    this.recording ??= new RecordedPlayhead()
    this.recording.plays(this.isRecordingPlaying)
    this.recording.begins()
  }

  /** A decoder is given another one only at a keyframe, and only one that is not what it has. */
  private configBefore({ config, keyframe }: ArrivedPicture): Segment | 'unusable' | null {
    if (config === null) return 'unusable'
    if (!keyframe || (this.given !== null && isSameVideoConfig(config, this.given))) return null
    const data = videoInitSegment(config)
    if (data === null) {
      this.fail('no usable config')
      return 'unusable'
    }
    this.given = config
    return { mime: videoMimeOf(config.codecString), data }
  }

  private onScreen(mediaSeconds: number): void {
    const origin = this.timeline.originAt(mediaSeconds)
    this.stalls.shown(this.now())
    if (origin === null || origin.role === 'burst') return
    this.capturedAtMs = origin.capturedAtMs
    const { takeoverAt } = this
    // The feed may be the one that showed the recording before.
    const isTaken = takeoverAt !== null && mediaSeconds + 0.0015 >= takeoverAt
    if (isTaken && origin.part.feed === this.active?.id) this.takeoverAt = null
    this.tellsPlayed(mediaSeconds * 1000)
    this.events.drawn?.(origin)
    const feed = this.feeds.find(({ id }) => id === origin.part.feed)
    if (feed === undefined || feed.wasShown) return
    feed.wasShown = true
    this.events.shown(feed.id)
    this.follow()
  }

  private follow(): void {
    if (this.isClosed || this.hasFailed) return
    if (this.recording !== null) return this.followRecording(this.recording)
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

  private followRecording(recording: RecordedPlayhead): void {
    const { video, queue } = this
    const { ranges } = queue
    const at = video.currentTime
    const input = { at, ranges, isSeeking: video.seeking, now: this.now() }
    const { seekTo, runs, againInMs } = recording.step(input)
    if (this.lookAgain !== null) clearTimeout(this.lookAgain)
    this.lookAgain = againInMs === null ? null : setTimeout(() => this.follow(), againInMs)
    if (video.playbackRate !== 1) video.playbackRate = 1
    if (runs === false && !video.paused) video.pause()
    if (seekTo !== null) video.currentTime = seekTo
    else if (runs !== false && video.paused) this.play()
    const first = ranges[0]?.start ?? at
    if (seekTo === null && at - first > TRIM_OVER_S) queue.trimBefore(at - KEEP_BEHIND_S)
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
    const mayStand = this.recording !== null && !this.recording.shouldMove
    if (document.hidden || hasSlept) this.lateness.forget()
    if (document.hidden || hasSlept || mayStand) return this.excuseStall()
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

const roleOf = ({ still, burst }: LivePicture): RecordedRole => {
  if (still === true) return 'still'
  return burst ? 'burst' : 'play'
}
