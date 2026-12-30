/**
 * One press, from the microphone to its end. The microphone comes first and the talk session after it:
 * while a person is asked for their microphone, nobody's camera is kept busy.
 *
 * A talk that is over for the person may not be over for the hub: until it has said so, the next one waits,
 * or it would be given the session of this one. `settled` tells.
 */
import type { StreamMessage } from '../connection'
import type { Microphone, MicrophoneTrouble, OpenMicrophone } from './microphone'
import { SpeechClock } from './speech-clock'
import type { TalkEnd, TalkOutcome, TalkReport, TalkState } from './talk-news'
import {
  type AskForTalkSession,
  asked,
  isBusy,
  isNoRight,
  isOver,
  refusalOf,
  refusalOfWord,
  wordOf,
} from './talk-request'
import { VoiceFrames } from './voice-frames'
import { VoiceWindow } from './voice-window'

/** The hub gives the camera about so long to wake up and to open its speaker. */
export const SESSION_MAX_MS = 20_000
/** From `talk.start`, or `talk.stop`, to the word of the hub. */
export const HUB_WORD_MAX_MS = 5_000
/** So long the hub may hold the speaker for a request before it answers: three calls of 5 s to the camera. */
export const HUB_OPENS_MAX_MS = 15_000
/**
 * From one request to the next. The hub ends a session 30 s after the last request came in, so one that
 * took 15 s to open is renewed at once: with one that is lost (8 s) and the pause (4 s) the next goes at 27 s.
 */
export const RENEW_EVERY_MS = 15_000
const RENEW_AGAIN_MS = 4_000
const RENEW_MAX_MS = 8_000
/** After a talk the camera lets go of its speaker, and the hub calls it busy until then. */
export const LETS_GO_MAX_MS = 5_000
const BUSY_AGAIN_MS = 400

export type TalkWord = Extract<StreamMessage, { t: `talk.${string}` }>
export type TalkSaid =
  | { readonly t: 'talk.start'; readonly talkSid: string }
  | { readonly t: 'talk.stop' }

/** The stream of the view, as far as a talk needs it. */
export interface TalkStream {
  /** The hub answered its `open`. */
  readonly isOpened: boolean
  /** ... and said that this person may talk through this camera. */
  readonly canTalk: boolean
  readonly isOver: boolean
  readonly connection: { readonly isOpen: boolean }
  /** Handed to the browser and not on the network yet. */
  readonly waitingBytes: number
  talk(command: TalkSaid): void
  /** @returns the number of the frame. `null`: the stream is over. */
  voice(timeMs: number, payload: Uint8Array): number | null
}

export interface OneTalkInput {
  readonly camera: number
  readonly stream: TalkStream
  readonly askForSession: AskForTalkSession
  readonly openMicrophone: OpenMicrophone
  /** The talk before. `false`: the hub never said that it is over. */
  readonly before: Promise<boolean>
  /** Until then a camera that is busy may be so because of an earlier talk of this view. */
  readonly ownBusyUntil: () => number
  readonly now: () => number
  readonly tell: (state: TalkState) => void
}

type Phase = 'microphone' | 'session' | 'asked' | 'talking' | 'over'
type Timer = ReturnType<typeof setTimeout>

export class OneTalk {
  /** The hub has nothing of this talk any more, and says nothing more of it. */
  readonly settled: Promise<boolean>
  private settle: (isSure: boolean) => void = () => undefined
  /** The hub opened a session for it. */
  private hadSession = false
  /** When the request went that has no answer. The hub may have it, and open a session for nobody. */
  private unansweredSince: number | null = null
  private isSettled = false
  private phase: Phase = 'microphone'
  private readonly pressedAt: number
  private microphone: Microphone | null = null
  /** Of the phase the talk is in. */
  private timer: Timer | null = null
  private renewTimer: Timer | null = null
  /** The stream is gone: an answer would find nobody. */
  private readonly gone = new AbortController()
  private readonly released = new AbortController()
  private readonly clock = new SpeechClock()
  private frames = new VoiceFrames()
  private readonly window = new VoiceWindow()
  private askedAt = 0
  private startedAfterMs: number | null = null
  private sent = 0
  private dropped = 0

  constructor(private readonly input: OneTalkInput) {
    this.pressedAt = input.now()
    this.settled = new Promise((resolve) => {
      this.settle = resolve
    })
  }

  get stream(): TalkStream {
    return this.input.stream
  }

  get isOver(): boolean {
    return this.phase === 'over'
  }

  /** Asked when it is settled: until when the hub may still call the camera busy because of it. */
  get busyUntil(): number {
    if (this.hadSession) return this.input.now() + LETS_GO_MAX_MS
    return this.unansweredSince === null ? -Infinity : this.unansweredSince + HUB_OPENS_MAX_MS
  }

  /** Everything that needs the touch of the person happens in this call. */
  start(): void {
    let microphone: Microphone
    try {
      microphone = this.input.openMicrophone({
        opened: () => this.listens(),
        samples: (samples, rate) => this.hears(samples, rate),
        failed: (reason, detail) => this.microphoneFailed(reason, detail),
      })
    } catch (error) {
      const detail = error instanceof Error ? error.name : null
      return this.microphoneFailed('microphone-failed', detail)
    }
    // One that failed at once has told so already.
    if (this.isOver) microphone.close()
    else this.microphone = microphone
  }

  end(reason: TalkEnd, detail: string | null = null): void {
    this.over({ state: 'ended', reason }, detail)
  }

  /** Whatever the hub still has of it ends with the stream. */
  streamGone(reason: TalkEnd): void {
    this.end(reason)
    this.gone.abort()
    this.settles(true)
  }

  heard(word: TalkWord): void {
    switch (word.t) {
      case 'talk.started':
        return this.starts()
      case 'talk.ack':
        return this.window.confirmed(word.seq)
      case 'talk.refused':
        this.settles(true)
        return this.refused(word.reason)
      case 'talk.ended':
        this.settles(true)
        return this.end(endOf(word.reason), word.reason)
    }
  }

  // ── On the way ────────────────────────────────────────────────────────────

  private listens(): void {
    if (this.phase !== 'microphone') return
    this.phase = 'session'
    void this.input.before.then((isSure) => {
      if (this.isOver) return this.settles(true)
      if (isSure) return this.asksForSession()
      this.settles(true)
      this.over({ state: 'refused', reason: 'no-answer', retryAfterS: null }, 'the talk before')
    })
  }

  private async asksForSession(): Promise<void> {
    const { camera, askForSession, now, ownBusyUntil } = this.input
    const { signal } = this.gone
    const sentAt = now()
    this.unansweredSince = sentAt
    const answer = await asked(askForSession, { camera, sid: null, ms: SESSION_MAX_MS, signal })
    if (answer.ok || answer.status !== null) this.unansweredSince = null
    this.hadSession = answer.ok
    if (answer.ok) {
      return this.isOver ? this.givesBack(answer.sid) : this.attaches(answer.sid, sentAt)
    }
    if (this.isOver) return this.settles(true)
    if (isBusy(answer) && now() < ownBusyUntil()) {
      return this.in(BUSY_AGAIN_MS, () => void this.asksForSession())
    }
    this.settles(true)
    const { retryAfterS } = answer
    this.over({ state: 'refused', reason: refusalOf(answer), retryAfterS }, wordOf(answer))
  }

  private attaches(talkSid: string, sentAt: number): void {
    this.phase = 'asked'
    this.askedAt = this.input.now()
    this.stream.talk({ t: 'talk.start', talkSid })
    this.renewsAfter(sentAt, talkSid)
    this.in(HUB_WORD_MAX_MS, () => {
      this.over({ state: 'refused', reason: 'no-answer', retryAfterS: null }, 'talk.start')
    })
  }

  /**
   * They let go while the hub opened it. A stream takes it and ends it: to end it by its number
   * would also end the talk of another tab, which has the same one.
   */
  private givesBack(talkSid: string): void {
    this.stream.talk({ t: 'talk.start', talkSid })
    this.stops()
  }

  private starts(): void {
    if (this.phase !== 'asked') return
    this.stopTimer()
    this.phase = 'talking'
    this.startedAfterMs = Math.round(this.input.now() - this.pressedAt)
    this.frames = new VoiceFrames()
    this.input.tell({ state: 'talking' })
  }

  private refused(word: Extract<TalkWord, { t: 'talk.refused' }>['reason']): void {
    this.over({ state: 'refused', reason: refusalOfWord(word), retryAfterS: null }, word)
  }

  private microphoneFailed(reason: MicrophoneTrouble, detail: string | null): void {
    if (this.phase === 'talking') this.end('microphone-lost', detail ?? reason)
    else this.over({ state: 'refused', reason, retryAfterS: null }, detail)
  }

  // ── The voice ─────────────────────────────────────────────────────────────

  private hears(samples: Float32Array, rate: number): void {
    if (this.isOver) return
    const spokenAt = this.clock.heard((samples.length * 1_000) / rate, this.input.now())
    // The hub takes a voice only from here on; what was said before would be late.
    if (this.phase !== 'talking') return
    try {
      for (const { payload, beforeMs } of this.frames.take(samples, rate)) {
        if (this.window.isUnheard(this.input.now())) return this.end('connection-lost', 'no ack')
        this.sends(payload, spokenAt - beforeMs)
      }
    } catch {
      this.microphoneFailed('microphone-failed', `${String(rate)} Hz`)
    }
  }

  private sends(payload: Uint8Array, spokenAt: number): void {
    const now = this.input.now()
    const timeMs = Math.max(0, Math.round(spokenAt - this.askedAt))
    const seq = this.window.mayGo(now, this.stream.waitingBytes)
      ? this.stream.voice(timeMs, payload)
      : null
    if (seq === null) {
      this.dropped += 1
      return
    }
    this.sent += 1
    this.window.sent(seq, now)
  }

  private renewsAfter(sentAt: number, sid: string): void {
    this.renewsIn(Math.max(0, sentAt + RENEW_EVERY_MS - this.input.now()), sid)
  }

  private renewsIn(ms: number, sid: string): void {
    this.renewTimer = setTimeout(() => void this.renews(sid), ms)
  }

  private async renews(sid: string): Promise<void> {
    const { camera, askForSession, now } = this.input
    const { signal } = this.released
    const sentAt = now()
    const answer = await asked(askForSession, { camera, sid, ms: RENEW_MAX_MS, signal })
    if (this.isOver) return
    if (answer.ok) return this.renewsAfter(sentAt, sid)
    if (isOver(answer)) {
      return this.end(isNoRight(answer) ? 'no-right' : 'session-lost', wordOf(answer))
    }
    // The hub ends it if none of them gets through.
    this.renewsIn(RENEW_AGAIN_MS, sid)
  }

  // ── The end ───────────────────────────────────────────────────────────────

  /** The one exit. */
  private over(outcome: TalkOutcome, detail: string | null): void {
    const { phase } = this
    if (phase === 'over') return
    this.phase = 'over'
    this.microphone?.close()
    this.microphone = null
    const isWaiting = this.timer !== null
    this.stopTimer()
    if (this.renewTimer !== null) clearTimeout(this.renewTimer)
    this.renewTimer = null
    this.released.abort()
    if (phase === 'asked' || phase === 'talking') this.stops()
    // Else the answer to the request settles it.
    else if (phase === 'microphone' || isWaiting) this.settles(true)
    this.input.tell({ ...outcome, report: this.reportWith(detail) })
  }

  /** Nothing to do when the hub ended it. */
  private stops(): void {
    if (this.isSettled) return
    if (this.stream.isOver) return this.settles(true)
    this.stream.talk({ t: 'talk.stop' })
    this.in(HUB_WORD_MAX_MS, () => this.settles(false))
  }

  private settles(isSure: boolean): void {
    if (this.isSettled) return
    this.isSettled = true
    // It waits for the word of the hub only.
    if (this.isOver) this.stopTimer()
    this.settle(isSure)
  }

  private reportWith(detail: string | null): TalkReport {
    const { startedAfterMs, sent, dropped } = this
    return { camera: this.input.camera, startedAfterMs, sent, dropped, detail }
  }

  private in(ms: number, run: () => void): void {
    this.stopTimer()
    this.timer = setTimeout(() => {
      this.timer = null
      run()
    }, ms)
  }

  private stopTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}

function endOf(word: Extract<TalkWord, { t: 'talk.ended' }>['reason']): TalkEnd {
  switch (word) {
    case 'silence':
    case 'time-limit':
      return word
    case 'session-gone':
      return 'session-lost'
    case 'access-changed':
      return 'no-right'
    default:
      return 'failed'
  }
}
