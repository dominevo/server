/**
 * One clip in a view, from the press of a person to its end. To open one may wake a camera that sleeps on
 * its battery, so the hub is asked once: whatever ends it, nothing here asks again. It says why and where
 * it stood, and the page opens another one.
 */
import { MediaStartSchema } from '@dominevo/types/media-protocol'
import type { Acquired, MediaConnection } from '../connection'
import type { PictureOrigin } from '../sink'
import type { ClipHost } from './clip-host'
import type { ClipAsked, ClipEnd, ClipNews, ClipOver, ClipState } from './clip-news'
import { ClipTimeline } from './clip-timeline'
import { isDenied, type SystemLimit, verdictOf } from './reasons'
import { asksForSignOfLife } from './sign-of-life'
import type { TimelineNews } from './timeline-news'
import { type Refusal, type StreamFailure, ViewStream } from './view-stream'

/** Its clips are visits of the recorder. */
const RECORDED_PROVIDER = 'analytics'
/** Heard so short a time ago, a connection is not asked whether it lives. */
const PROVEN_MS = 2_000
const LOOK_EVERY_MS = 25

interface End {
  readonly reason: ClipEnd
  readonly detail?: string | null
  readonly isFinal?: boolean
  /** Given: the view goes with it. */
  readonly limit?: SystemLimit
}

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

export class ViewClip {
  readonly timeline: ClipTimeline
  stream: ViewStream | null = null
  /** The hub was asked for it. */
  isAsked = false
  isOver = false
  /** The page went on to something else, or closed the view: what the view says is not of this one. */
  private isLeft = false
  /** Its last word, until it is told. */
  private lastWord: ClipOver | null = null
  private said: ClipState | null = null
  private isDrawn = false
  /** The hub said that the person may not see it any more, and ends the stream next. */
  private isDenied = false
  private readonly giveUp = new AbortController()

  constructor(
    private readonly clip: ClipAsked,
    private readonly host: ClipHost,
  ) {
    this.timeline = new ClipTimeline({
      clip,
      sink: () => host.sink(),
      isServed: () => host.isServed('clips'),
      // There is one stream for a clip. What was asked before it is there is sent with its `open`.
      reopens: () => undefined,
      leavesLive: () => undefined,
      isLiveAgain: () => undefined,
      staysRecorded: () => undefined,
      asksForLive: () => undefined,
      profileRefused: () => undefined,
      isFrozen: () => this.ends({ reason: 'frozen' }),
      tell: (news) => this.heard(news),
      tellRate: (rate) => this.tell({ kind: 'rate', rate }),
      nextFrame: host.nextFrame,
      now: host.now,
    })
  }

  async open(): Promise<void> {
    const { host } = this
    this.isIn('opening')
    // The page may have gone on when it heard that.
    if (this.isOver) return
    host.events.state({ state: 'connecting', waitingFor: null })
    if (this.isOver) return
    const refused = this.refusedHere()
    if (refused !== null) return this.ends({ reason: refused, isFinal: true })
    const taken = await this.connects()
    if (this.isOver) return
    if (!taken.ok) return this.notConnected(taken)
    if (host.isHidden()) return this.ends({ reason: 'page-hidden' })
    const { connection, warm } = taken
    host.log.connected(connection, warm)
    if (!connection.features.includes('clips')) {
      return this.ends({ reason: 'command-unsupported', isFinal: true })
    }
    const sink = host.makeSink()
    if (sink === null) return this.cannot('no-media-source')
    this.stream = this.streamOn(connection, sink)
    this.timeline.opensOn(this.stream)
    this.isAsked = true
    this.stream.open()
  }

  /** It is not even tried. */
  refuses(reason: ClipEnd): void {
    this.ends({ reason })
  }

  /** This system has no way to show it, and the view is handed over. */
  cannot(limit: SystemLimit): void {
    this.ends({ reason: limit, isFinal: true, limit })
  }

  /** The page goes on to something else. */
  leaves(): void {
    this.isLeft = true
    this.ends({ reason: 'left' })
    // It was ending, and the page heard something else of it first.
    this.tellsLastWord()
  }

  /** The view is closed: nothing is said any more. */
  close(): void {
    this.isOver = true
    this.isLeft = true
    this.lastWord = null
    this.giveUp.abort()
    this.timeline.close()
    this.stream?.close()
  }

  // ── What the screen says ──────────────────────────────────────────────────

  shown(feed: number): void {
    const { stream } = this
    if (this.isOver || stream?.feed.id !== feed) return
    stream.nowShown()
    this.host.shown(stream)
  }

  drawn(picture: PictureOrigin): void {
    // What was shown before the clip has moments of another axis.
    if (this.isOver || this.stream?.feed.id !== picture.part.feed) return
    this.isDrawn = true
    this.timeline.drawn(picture)
  }

  standing(feed: number, forMs: number): void {
    const { stream } = this
    if (!this.isOver && stream?.feed.id === feed && stream.waitingFor === null) {
      return this.timeline.standing(forMs)
    }
    this.host.sink()?.excuseStall()
  }

  /** The buffer or the decoder gave up. */
  broken(detail: string): void {
    this.ends({ reason: 'buffer-error', detail })
  }

  // ── The way to the hub ────────────────────────────────────────────────────

  private refusedHere(): ClipEnd | null {
    const { clipId, provider, offsetMs = 0 } = this.clip
    if (provider === RECORDED_PROVIDER) return 'is-a-recording'
    const start = { kind: 'clip', clipId, provider, offsetMs }
    return MediaStartSchema.safeParse(start).success ? null : 'bad-request'
  }

  /**
   * One that lives: an `open` that is lost on a dead one may have reached the camera, and nobody would
   * know. Up to there nothing was asked, so another connection costs the camera nothing.
   */
  private async connects(): Promise<Acquired> {
    const { link } = this.host
    const options = { signal: this.giveUp.signal, atOnce: true }
    const taken = await link.acquire(options)
    if (!taken.ok || !taken.warm || this.isOver) return taken
    if (await this.lives(taken.connection)) return taken
    if (this.isOver) return taken
    link.giveUp(taken.connection)
    return link.acquire(options)
  }

  private async lives(connection: MediaConnection): Promise<boolean> {
    const { now } = this.host
    if (now() - connection.heardAt <= PROVEN_MS) return connection.isOpen
    const life = asksForSignOfLife(connection, now)
    for (let left = life.ms; left > 0 && life.isMissing(); left -= LOOK_EVERY_MS) {
      await pause(LOOK_EVERY_MS)
      if (this.isOver) return false
    }
    return connection.isOpen && !life.isMissing()
  }

  private notConnected(taken: Extract<Acquired, { ok: false }>): void {
    switch (taken.kind) {
      case 'cannot':
        return this.cannot(taken.limit)
      case 'forbidden':
        return this.denied('scope')
      case 'failed':
        return this.ends({ reason: taken.failure, detail: taken.detail })
    }
  }

  private streamOn(
    connection: MediaConnection,
    sink: NonNullable<ReturnType<ClipHost['sink']>>,
  ): ViewStream {
    const { host, clip, timeline } = this
    const stream: ViewStream = new ViewStream({
      connection,
      sink,
      timeline,
      answers: host.answers,
      sound: host.sound,
      talk: false,
      camera: clip.camera ?? host.camera,
      profile: host.quality(),
      // Its provider chooses once, and the size of the view is nothing to it.
      view: null,
      intent: 'play',
      now: host.now,
      events: {
        opened: () => host.sound.streams(),
        waiting: (waitingFor) => {
          host.log.waited(waitingFor)
          if (!stream.isShown) host.events.state({ state: 'connecting', waitingFor })
        },
        served: (picture) => host.events.served(picture),
        sound: () => host.sound.hubSaid(stream.soundWord),
        talk: () => undefined,
        shown: () => undefined,
        attached: ({ source }) => host.log.attached(source),
        clipInfo: ({ durationMs, audio, audioReason, incomplete, seekBack, drag, rates }) => {
          const allows = { seekBack, drag, rates }
          timeline.knows(allows)
          this.tell({ kind: 'info', durationMs, audio, audioReason, incomplete, ...allows })
        },
        failed: (failure) => this.failed(failure),
      },
    })
    return stream
  }

  // ── Its end ───────────────────────────────────────────────────────────────

  private failed(failure: StreamFailure): void {
    switch (failure.kind) {
      case 'refused':
        return this.refused(failure.refusal)
      case 'late':
        return this.ends({ reason: 'no-picture', detail: failure.detail })
      case 'lost':
        return this.ends({ reason: 'connection-lost', detail: failure.end })
      case 'ended': {
        const { reason } = failure
        if (this.isDenied) return this.denied('not-found')
        return this.ends({ reason: reason === 'source-lost' ? reason : 'failed', detail: reason })
      }
    }
  }

  private refused({ reason, codec }: Refusal): void {
    if (isDenied(reason)) return this.denied(reason)
    // A decoder that broke once is asked again when the page does.
    const isForgiven =
      reason === 'codec-unsupported' && this.host.answers.forgive(codec ?? undefined)
    const verdict = verdictOf(reason)
    const isFinal = !isForgiven && (verdict === 'final' || verdict === 'missing')
    this.ends({ reason, detail: codec, isFinal })
  }

  private denied(reason: ClipEnd): void {
    this.host.removesPicture()
    this.ends({ reason, isFinal: true })
  }

  private ends({ reason, detail = null, isFinal = false, limit }: End): void {
    if (this.isOver) return
    const { host, timeline } = this
    const { offsetMs } = timeline
    this.isOver = true
    this.lastWord = { reason, detail, offsetMs, isFinal }
    this.giveUp.abort()
    // The steps that wait hear that they are not drawn.
    timeline.lost()
    timeline.close()
    this.stream?.close()
    // What is still in the buffer would go on after the word that it is over.
    host.sink()?.plays(false)
    host.sound.silence()
    this.tellsLastWord()
    if (this.isLeft) return
    if (limit === undefined) host.events.state({ state: 'error', reason, isFinal })
    else host.leaves(limit)
  }

  /** Before anything is told of what the page goes on to. */
  private tellsLastWord(): void {
    const { lastWord } = this
    this.lastWord = null
    if (lastWord !== null) this.host.events.clip({ kind: 'over', ...lastWord })
  }

  // ── What is told ──────────────────────────────────────────────────────────

  private heard(news: TimelineNews): void {
    switch (news.kind) {
      case 'state': {
        const { state } = news
        if (this.isOver || state === 'live') return
        return this.isIn(state === 'loading' && !this.isDrawn ? 'opening' : state)
      }
      case 'position':
        return this.tell({ kind: 'position', offsetMs: news.atMs })
      case 'refused':
        this.isDenied ||= isDenied(news.reason)
        return this.tell(news)
      case 'gap':
        return
      default:
        // A step that waits hears its end also when the clip is over.
        return this.host.events.clip(news)
    }
  }

  private isIn(state: ClipState): void {
    if (state === this.said) return
    this.said = state
    this.tell({ kind: 'state', state })
  }

  private tell(news: ClipNews): void {
    if (!this.isOver) this.host.events.clip(news)
  }
}
