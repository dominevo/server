/** The talking of one view: whether a press would do something, and the talk of the last one. */
import { hasBrowserMicrophone, openBrowserMicrophone } from './microphone'
import { OneTalk, type TalkStream, type TalkWord } from './one-talk'
import type {
  TalkCommands,
  TalkEnd,
  TalkNews,
  TalkObstacle,
  TalkOptions,
  TalkState,
} from './talk-news'

export interface ViewTalkInput {
  readonly camera: number
  /** `undefined`: the page does not talk, and is told nothing of it. */
  readonly options: TalkOptions | undefined
  /** Whether the hub serves it. `null`: not known yet. */
  readonly isServed: () => boolean | null
  /** The stream that is shown, or being opened to be. */
  readonly stream: () => TalkStream | null
  /** The view shows the live picture, and is not on its way to or from it. */
  readonly isLive: () => boolean
  /** Its stream is of no camera that could be talked through. */
  readonly isClip: () => boolean
  readonly now: () => number
  readonly tell: (news: TalkNews) => void
}

export class ViewTalk implements TalkCommands {
  /** The one that is on, and those the hub has not let go of yet. */
  private talks: readonly OneTalk[] = []
  private state: TalkState = { state: 'idle' }
  private said: TalkNews | null = null
  private ownBusyUntil = -Infinity
  private before: Promise<boolean> = Promise.resolve(true)
  private hasBegun = false
  private isClosing = false
  private isOver = false
  private toldState: TalkState | null = null

  constructor(private readonly input: ViewTalkInput) {}

  /** The hub is asked whether the camera can be talked to. */
  get isAsked(): boolean {
    return this.input.options !== undefined
  }

  /** A talk is on, or on its way: its stream is not changed under it. */
  get isOn(): boolean {
    return this.current !== null
  }

  /** The view starts. */
  begin(): void {
    this.hasBegun = true
    this.tells()
  }

  start(): void {
    if (this.isClosing || this.current !== null) return
    const { camera, options, now } = this.input
    const stream = this.input.stream()
    if (this.obstacle !== null || options === undefined || stream === null) {
      const report = { camera, startedAfterMs: null, sent: 0, dropped: 0, detail: null }
      this.state = { state: 'refused', reason: 'not-possible', retryAfterS: null, report }
      return this.tells()
    }
    const { askForSession, openMicrophone = openBrowserMicrophone } = options
    const talk = new OneTalk({
      camera,
      stream,
      askForSession,
      openMicrophone,
      now,
      before: this.before,
      ownBusyUntil: () => this.ownBusyUntil,
      tell: (state) => this.is(state),
    })
    this.talks = [...this.talks, talk]
    this.before = talk.settled
    void talk.settled.then(() => {
      this.ownBusyUntil = Math.max(this.ownBusyUntil, talk.busyUntil)
      this.talks = this.talks.filter((other) => other !== talk)
    })
    this.is({ state: 'starting' })
    // The owner may have let go when it heard that.
    if (!talk.isOver) talk.start()
  }

  stop(): void {
    this.current?.end('released')
  }

  /** The hub said something on a stream of the view. */
  heard(stream: TalkStream, word: TalkWord): void {
    // The first one: the next asks nothing of the hub before that is settled.
    this.talks.find((talk) => talk.stream === stream)?.heard(word)
  }

  /** The stream, or what it shows, may be another one. */
  fits(): void {
    const stream = this.input.stream()
    for (const talk of this.talks) {
      if (talk.stream !== stream || talk.stream.isOver) talk.streamGone(this.whyGone(talk.stream))
    }
    if (!this.input.isLive()) this.current?.end('recording')
    this.tells()
  }

  hidden(): void {
    this.current?.end('page-hidden')
  }

  /** Before the streams of the view are closed. */
  close(): void {
    this.isClosing = true
    for (const talk of this.talks) talk.streamGone('view-closed')
    this.isOver = true
  }

  private get current(): OneTalk | null {
    return this.talks.find((talk) => !talk.isOver) ?? null
  }

  private whyGone(stream: TalkStream): TalkEnd {
    if (!stream.connection.isOpen) return 'connection-lost'
    return this.input.isLive() ? 'stream-changed' : 'recording'
  }

  private get obstacle(): TalkObstacle | null {
    const { options, isServed, isLive } = this.input
    if (options === undefined) return 'not-asked'
    if (options.openMicrophone === undefined && !hasBrowserMicrophone()) {
      return 'no-microphone-access'
    }
    if (isServed() === false) return 'hub'
    if (this.input.isClip()) return 'recording'
    const stream = this.input.stream()
    if (stream?.isOpened !== true || stream.isOver) return 'not-open'
    if (!stream.canTalk) return 'camera'
    return isLive() ? null : 'recording'
  }

  private is(state: TalkState): void {
    this.state = state
    this.tells()
  }

  /** Each change once, and each end of a talk once: what comes after it is told without it. */
  private tells(): void {
    const { obstacle, said } = this
    if (!this.hasBegun || this.isOver || !this.isAsked) return
    if (this.toldState === this.state) {
      if (said?.obstacle === obstacle) return
      if (this.current === null) this.state = { state: 'idle' }
    }
    const { state } = this
    this.toldState = state
    this.said = { ...state, obstacle }
    this.input.tell(this.said)
  }
}
