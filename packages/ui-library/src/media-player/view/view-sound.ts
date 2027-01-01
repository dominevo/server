/**
 * The sound of a view, and the one owner of mute: while it is muted no sound is asked of the hub, and
 * there is no element that could make any. It outlives the streams and the picture's own element, so
 * a change of quality or of connection keeps what the person chose. Nothing here stops a picture.
 * Who asks for the sound as a track has it from `loans`, muted or not, and changes nothing here.
 */
import type { AudioConfig } from '@dominevo/types/media-protocol'
import { RetryPace, STEADY_MS } from '../connection'
import {
  addTallies,
  type LineDelay,
  makeSoundContext,
  type MediaSourceChoice,
  type PictureMoment,
  type PicturePart,
  type SoundContext,
  NO_TALLY,
  type SoundLimit,
  SoundSink,
  type SoundTally,
} from '../sink'
import { onTouches } from './next-touch'
import { SoundLoans } from './sound-loans'
import { NO_SOUND_YET, type SoundNews, type SoundReport, type SoundWord } from './sound-news'

/** An element that broke at once would break again at once. */
const FAILED_LEAST_MS = 1_000
/** While sound is on its report is said again so often, when something happened. */
export const REPORT_EVERY_MS = 60_000

export interface ViewSoundInput {
  /** `null`: this browser has no media source, and the view is not shown here at all. */
  readonly choice: MediaSourceChoice | null
  readonly isMuted: boolean
  readonly makeElement: () => HTMLAudioElement
  /** For a track. Default: the browser's own. */
  readonly makeContext?: () => SoundContext | null
  /** What is on the screen. */
  readonly pictureNow: () => PictureMoment | null
  /** The sound comes so much too late for the picture. `null`: it does not matter any more. */
  readonly holdPicture: (ms: number | null) => void
  /** What the line did to the pictures, and what the playhead gives for it. `null`: no picture. */
  readonly lineDelay?: () => LineDelay | null
  /** The sound arrives after its pictures, steadily or at times: the line carries them badly together. */
  readonly arrivesLate?: () => void
  /** Sound is wanted, or not any more: the streams of the view tell the hub. */
  readonly changed: () => void
  readonly tell: (news: SoundNews) => void
  /** From the start of the view. */
  readonly sinceStart: () => number
  readonly now: () => number
  /** `null`: no hub said a word yet. */
  readonly isServed: () => boolean | null
  readonly random?: () => number
}

type Said = Pick<SoundNews, 'state' | 'reason'>

export class ViewSound {
  readonly loans: SoundLoans
  private isMuted: boolean
  /** One for the life of the view: a browser that let a person start it lets it start again. */
  private element: HTMLAudioElement | null = null
  private sink: SoundSink | null = null
  private readonly pace: RetryPace
  private againTimer: ReturnType<typeof setTimeout> | null = null
  private reportTimer: ReturnType<typeof setInterval> | null = null
  /** What the report counted when the clock last said it, or at the unmuting. */
  private reported = ''
  private failure: string | null = null
  /** How each stream sounds. Said once by the hub, and told to every sink; `null`: it was unusable. */
  private readonly configs = new WeakMap<PicturePart, AudioConfig | null>()
  /** Why frames of a stream are not played by the sink that is there now. */
  private limits = new WeakMap<PicturePart, SoundLimit>()
  /** The view has no stream, and nothing to hear. */
  private isAlone = false
  private word: SoundWord = { isThere: null, isSent: null, reason: null }
  private isHeard = false
  private isBlocked = false
  private heardSince: number | null = null
  private report: SoundReport = NO_SOUND_YET
  /** Of the sinks before the one that is there, since the last unmuting. */
  private tallied: SoundTally = NO_TALLY
  private said: Omit<SoundNews, 'report'> | null = null
  private touches: AbortController | null = null
  private hasBegun = false
  private isOver = false

  constructor(private readonly input: ViewSoundInput) {
    this.isMuted = input.isMuted
    this.pace = new RetryPace(input.random)
    this.loans = new SoundLoans({
      choice: input.choice,
      makeContext: input.makeContext ?? makeSoundContext,
      pictureNow: input.pictureNow,
      configOf: (part) => this.configs.get(part),
      word: () => this.word,
      isServed: input.isServed,
      isAlone: () => this.isAlone,
      changed: input.changed,
      now: input.now,
    })
  }

  /** Of the hub: sound is sent only while somebody listens, or has a track of it. */
  get isAsked(): boolean {
    const isListening = !this.isMuted && this.failure === null
    return this.hasBegun && !this.isOver && (isListening || this.loans.isAsked)
  }

  /** The view starts. */
  begin(): void {
    // Closed before it started: a sink made now would be closed by nothing.
    if (this.isOver) return
    this.hasBegun = true
    if (!this.isMuted) this.starts()
  }

  /** Unmuted again while the browser wants a touch: it is tried once more. */
  setMuted(isMuted: boolean): void {
    if (this.isOver) return
    if (isMuted === this.isMuted) {
      if (!isMuted) this.sink?.tryAgain()
      return
    }
    this.isMuted = isMuted
    if (!this.hasBegun) return
    if (!isMuted) return this.starts()
    this.stops()
    this.input.changed()
    this.tell()
  }

  /** Of the stream that is shown. */
  hubSaid(word: SoundWord): void {
    this.word = word.isThere === null ? { ...word, isThere: this.word.isThere } : word
    if (this.hasBegun) this.tell()
    this.loans.tells()
  }

  /** @param config `null`: the hub sent one that cannot be read. */
  config(part: PicturePart, config: AudioConfig | null): void {
    this.configs.set(part, config)
    this.loans.config(part, config)
    if (this.sink === null) return
    this.introduces(this.sink, part)
    this.tell()
  }

  frame(part: PicturePart, timeMs: number, payload: Uint8Array): void {
    const { sink } = this
    this.loans.frame(part, timeMs, payload)
    if (sink === null) return
    if (!sink.knows(part) && !this.limits.has(part)) this.introduces(sink, part)
    sink.frame(part, timeMs, payload)
    this.tell()
  }

  /** The view lost its streams for good: nothing is heard, and nothing runs until there is another. */
  silence(): void {
    if (!this.hasBegun || this.isOver) return
    this.isAlone = true
    this.stops()
    this.tell()
    this.loans.silence()
  }

  /** The view has a stream. */
  streams(): void {
    if (!this.isAlone || this.isOver) return
    this.isAlone = false
    if (!this.isMuted) this.makeSink()
    this.tell()
    this.loans.tells()
  }

  /** The page is back: what failed in the background is no measure for now. */
  tryNow(): void {
    this.pace.reset()
    this.loans.wakes()
    if (this.againTimer === null) return
    this.stops()
    this.makeSink()
    this.input.changed()
    this.tell()
  }

  close(): void {
    if (this.isOver) return
    this.stops()
    this.isOver = true
    // Both are over before the page hears of either.
    this.loans.close()
    if (this.report.askedMs !== null) this.say({ state: 'ended', reason: null })
  }

  private starts(): void {
    this.report = { ...NO_SOUND_YET, askedMs: this.input.sinceStart() }
    this.tallied = NO_TALLY
    this.pace.reset()
    // The element first, in the touch that asked for it.
    this.makeSink()
    this.reported = countsOf(this.report)
    this.input.changed()
    this.tell()
  }

  /** Sound is on and nothing changed: what happened meanwhile is said, if anything did. */
  private reportsAgain(): void {
    if (this.said === null) return
    this.measured()
    if (countsOf(this.report) === this.reported) return
    this.reported = countsOf(this.report)
    this.input.tell({ ...this.said, report: this.report, isAgain: true })
  }

  private stops(): void {
    if (this.reportTimer !== null) clearInterval(this.reportTimer)
    this.reportTimer = null
    if (this.againTimer !== null) clearTimeout(this.againTimer)
    this.againTimer = null
    this.failure = null
    this.dropSink()
    this.input.holdPicture(null)
  }

  private introduces(sink: SoundSink, part: PicturePart): void {
    const config = this.configs.get(part)
    const limit = config === undefined ? 'no config' : sink.config(part, config)
    if (limit === null) this.limits.delete(part)
    else this.limits.set(part, limit)
  }

  /** Of the stream on the screen: one that is not shown yet may be another matter. */
  private get limit(): SoundLimit | null {
    const part = this.input.pictureNow()?.part
    return part === undefined ? null : (this.limits.get(part) ?? null)
  }

  private makeSink(): void {
    const { choice, makeElement, pictureNow, now } = this.input
    if (choice === null || this.isAlone) return
    this.element ??= makeElement()
    this.sink = new SoundSink(
      this.element,
      choice,
      pictureNow,
      {
        heard: (isHeard) => this.onHeard(isHeard),
        blocked: (isBlocked) => this.onBlocked(isBlocked),
        late: (ms) => {
          this.input.holdPicture(ms)
          this.input.arrivesLate?.()
        },
        overdue: () => this.input.arrivesLate?.(),
        failed: (detail) => this.onFailed(detail),
      },
      now,
    )
    this.reportTimer ??= setInterval(() => this.reportsAgain(), REPORT_EVERY_MS)
  }

  private dropSink(): void {
    this.measured()
    const { sink } = this
    if (sink !== null) this.tallied = addTallies(this.tallied, sink.tally)
    this.sink = null
    this.limits = new WeakMap()
    this.isHeard = false
    this.heardSince = null
    this.waitsForTouch(false)
    sink?.close()
  }

  private onHeard(isHeard: boolean): void {
    this.isHeard = isHeard
    this.heardSince = isHeard ? this.input.now() : null
    const { askedMs, heardAfterMs } = this.report
    if (isHeard && heardAfterMs === null && askedMs !== null) {
      this.report = { ...this.report, heardAfterMs: this.input.sinceStart() - askedMs }
    }
    this.tell()
  }

  private onBlocked(isBlocked: boolean): void {
    this.waitsForTouch(isBlocked)
    this.tell()
  }

  private waitsForTouch(waits: boolean): void {
    this.isBlocked = waits
    this.touches?.abort()
    this.touches = null
    if (!waits) return
    this.touches = new AbortController()
    onTouches(this.touches.signal, () => this.sink?.tryAgain())
  }

  private onFailed(detail: string): void {
    const { heardSince } = this
    if (heardSince !== null && this.input.now() - heardSince >= STEADY_MS) this.pace.reset()
    this.dropSink()
    this.failure = detail
    // Nobody listens until then.
    this.input.changed()
    this.againTimer = setTimeout(() => {
      this.againTimer = null
      this.failure = null
      this.makeSink()
      this.input.changed()
      this.tell()
    }, this.pace.next(FAILED_LEAST_MS))
    // Last: the page may close the view when it hears that.
    this.tell()
  }

  private measured(): void {
    if (this.sink === null) return
    const { offsetMs, restarts, tally } = this.sink
    const line = this.input.lineDelay?.() ?? null
    this.report = {
      ...this.report,
      ...addTallies(this.tallied, tally),
      ...(line ?? {}),
      offsetMs: offsetMs ?? this.report.offsetMs,
      restarts: Math.max(restarts, this.report.restarts),
    }
  }

  private get now(): Said {
    if (this.isMuted) return { state: 'muted', reason: null }
    if (this.isAlone) return { state: 'silent', reason: 'no-picture' }
    if (this.failure !== null) return { state: 'failed', reason: this.failure }
    if (this.word.isThere === false) return { state: 'silent', reason: 'no-track' }
    const { isSent, reason } = this.word
    // `not-asked` is the answer to what was asked before.
    if (isSent === false && reason !== 'not-asked') return { state: 'silent', reason }
    const { limit } = this
    if (limit !== null) return { state: 'silent', reason: limit }
    if (this.isBlocked) return { state: 'blocked', reason: null }
    return { state: this.isHeard ? 'heard' : 'waiting', reason: null }
  }

  /** Each change once. */
  private tell(): void {
    const { state, reason } = this.now
    const { said, word } = this
    const isSame = said?.state === state && said.reason === reason
    if (isSame && said.isThere === word.isThere && said.isServed === this.input.isServed()) return
    this.say({ state, reason })
  }

  private say(now: Said): void {
    this.measured()
    this.said = { ...now, isThere: this.word.isThere, isServed: this.input.isServed() }
    this.input.tell({ ...this.said, report: this.report })
  }
}

/** What has to change for a report to be said again: something that happened, not a measure. */
const countsOf = ({ stalls, holes, quiets, restarts, lateBunches, heldMs }: SoundReport): string =>
  [stalls, holes, quiets, restarts, lateBunches, heldMs].join(' ')
