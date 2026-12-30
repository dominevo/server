/**
 * The sound of a view as a track, for as long as somebody asks for it: one who records the picture, which
 * has none of its own. What a person hears comes from elsewhere (`ViewSound`) and does not change.
 */
import type { AudioConfig } from '@dominevo/types/media-protocol'
import {
  type MediaSourceChoice,
  type PictureMoment,
  type PicturePart,
  type SoundContext,
  type SoundLimit,
  type SoundOutlet,
  SoundTap,
} from '../sink'
import { onTouches } from './next-touch'
import { isDenied } from './reasons'
import type { SoundWord } from './sound-news'
import type {
  LentSound,
  OnSoundTrack,
  SoundNotLent,
  SoundTrackNews,
  SoundTrackObstacle,
  SoundTrackOutlook,
  SoundTrackSilence,
} from './sound-track-news'

/** A browser that is about to start needs a moment, and is not blocked. */
const STARTS_MS = 500
/** What the hub sends mostly. */
const USUAL = 'audio/mp4; codecs="mp4a.40.2"'

export interface SoundLoansInput {
  readonly choice: MediaSourceChoice | null
  readonly makeContext: () => SoundContext | null
  readonly pictureNow: () => PictureMoment | null
  readonly configOf: (part: PicturePart) => AudioConfig | null | undefined
  /** What the hub said last of the stream that is shown. */
  readonly word: () => SoundWord
  readonly isServed: () => boolean | null
  /** The view has no stream. */
  readonly isAlone: () => boolean
  /** Somebody asks, or nobody any more: the streams of the view tell the hub. */
  readonly changed: () => void
  readonly now: () => number
}

interface Loan {
  readonly outlet: SoundOutlet
  readonly track: MediaStreamTrack
  readonly tell: OnSoundTrack
}

interface Studio {
  readonly context: SoundContext
  readonly tap: SoundTap
  /** Ends what waits for a touch, or for the page to be back. */
  readonly over: AbortController
}

/** What the hub says of its silence, or of its refusal to send any. */
function silenceOf(reason: string | null): SoundTrackSilence {
  if (reason !== null && isDenied(reason)) return 'no-right'
  switch (reason) {
    case 'not-asked':
      return 'waiting'
    case 'no-track':
    case 'rate':
      return reason
    case 'unsupported-codec':
      return 'codec'
    case 'command-unsupported':
      return 'not-served'
    default:
      return 'failed'
  }
}

const isAlike = (one: SoundTrackNews | null, other: SoundTrackNews): boolean =>
  one?.kind === other.kind &&
  (one.kind !== 'silent' || (other.kind === 'silent' && one.reason === other.reason))

export class SoundLoans {
  private loans: readonly Loan[] = []
  private studio: Studio | null = null
  private limits = new WeakMap<PicturePart, SoundLimit>()
  private isBlocked = false
  private said: SoundTrackNews | null = null
  private isOver = false
  /** `false`: this browser has none, which does not change. */
  private hasContext = true

  constructor(private readonly input: SoundLoansInput) {}

  /** Of the hub: sound is wanted, whether or not a person hears it. */
  get isAsked(): boolean {
    return this.loans.length > 0
  }

  get outlook(): SoundTrackOutlook {
    if (this.isOver) return 'view-closed'
    if (!this.hasContext) return 'browser'
    const obstacle = this.obstacle
    if (obstacle !== null) return obstacle
    if (this.input.choice?.canPlay(USUAL) !== true) return 'codec'
    return this.input.word().isThere === null ? 'not-known' : 'possible'
  }

  /** In the touch of the person, if there is one: later the browser may want another. */
  ask(tell: OnSoundTrack): LentSound | SoundNotLent {
    if (this.isOver) return { ok: false, reason: 'view-closed' }
    const studio = this.studio ?? this.opens()
    const outlet = studio?.tap.makeOutlet()
    const [track] = outlet?.stream.getAudioTracks() ?? []
    if (outlet === undefined || track === undefined) {
      this.hasContext = false
      this.closesIfUnused()
      return { ok: false, reason: 'browser' }
    }
    const loan = { outlet, track, tell }
    this.loans = [...this.loans, loan]
    if (this.loans.length === 1) this.input.changed()
    // Not before the page has the track.
    queueMicrotask(() => this.loans.includes(loan) && loan.tell(this.now))
    this.said ??= this.now
    return { ok: true, track, giveBack: () => this.takesBack(loan) }
  }

  config(part: PicturePart, config: AudioConfig | null): void {
    if (this.studio === null) return
    this.introduces(this.studio.tap, part, config)
    this.tells()
  }

  frame(part: PicturePart, timeMs: number, payload: Uint8Array): void {
    const { studio } = this
    if (studio === null) return
    if (!studio.tap.knows(part) && !this.limits.has(part)) {
      this.introduces(studio.tap, part, this.input.configOf(part))
    }
    studio.tap.frame(part, timeMs, payload)
    this.tells()
  }

  /** The hub, or the view, said something. */
  tells(): void {
    if (this.loans.length === 0) return
    const { now } = this
    if (isAlike(this.said, now)) return
    this.said = now
    for (const loan of this.loans) loan.tell(now)
  }

  silence(): void {
    this.studio?.tap.silence()
    this.tells()
  }

  /** The page is back, or was touched: a browser that stopped the sound starts it now. */
  wakes(): void {
    const { studio } = this
    if (studio !== null && studio.context.state !== 'running') this.starts(studio)
  }

  close(): void {
    this.ends('view-closed')
    this.isOver = true
  }

  private get obstacle(): Exclude<SoundTrackObstacle, 'browser' | 'view-closed'> | null {
    const { isAlone, isServed, word, pictureNow } = this.input
    if (isAlone()) return 'no-picture'
    if (isServed() === false) return 'not-served'
    const { isThere, reason } = word()
    if (isThere === false) return 'no-track'
    if (reason !== null && isDenied(reason)) return 'no-right'
    if (reason === 'unsupported-codec') return 'codec'
    const part = pictureNow()?.part
    const limit = part === undefined ? undefined : this.limits.get(part)
    // A config that is not here yet is on its way.
    return limit === undefined || limit === 'no config' ? null : 'codec'
  }

  private get now(): SoundTrackNews {
    if (this.isBlocked) return { kind: 'blocked' }
    const { obstacle } = this
    if (obstacle !== null) return { kind: 'silent', reason: obstacle }
    const state = this.studio?.tap.state ?? 'waiting'
    if (state === 'sounding') return { kind: state }
    const { isSent, reason } = this.input.word()
    if (isSent === false) return { kind: 'silent', reason: silenceOf(reason) }
    return { kind: 'silent', reason: state }
  }

  private opens(): Studio | null {
    const { choice, makeContext, pictureNow, now } = this.input
    const context = choice === null ? null : makeContext()
    if (choice === null || context === null) return null
    const changed = (): void => this.tells()
    const tap = new SoundTap({ context, choice, pictureNow, changed, now })
    const studio: Studio = { context, tap, over: new AbortController() }
    this.studio = studio
    context.addEventListener('statechange', () => this.changed(studio))
    onTouches(studio.over.signal, () => this.wakes())
    if (context.state !== 'running') this.starts(studio)
    return studio
  }

  private starts(studio: Studio): void {
    // One that is not allowed is not answered, or says no; the state tells either way.
    studio.context.resume().then(
      () => this.changed(studio),
      () => this.changed(studio),
    )
    setTimeout(() => {
      if (this.studio !== studio || studio.context.state === 'running') return
      this.isBlocked = true
      this.tells()
    }, STARTS_MS)
  }

  private changed(studio: Studio): void {
    if (this.studio !== studio) return
    const { state } = studio.context
    // Nobody here closed it.
    if (state === 'closed') return this.ends('browser')
    if (state === 'running') this.isBlocked = false
    this.tells()
  }

  private introduces(
    tap: SoundTap,
    part: PicturePart,
    config: AudioConfig | null | undefined,
  ): void {
    const limit = config === undefined ? 'no config' : tap.config(part, config)
    if (limit === null) this.limits.delete(part)
    else this.limits.set(part, limit)
  }

  private takesBack(loan: Loan): void {
    if (!this.loans.includes(loan)) return
    this.loans = this.loans.filter((one) => one !== loan)
    this.stops(loan)
    if (this.closesIfUnused()) this.input.changed()
  }

  private ends(reason: 'view-closed' | 'browser'): void {
    const { loans } = this
    this.loans = []
    for (const loan of loans) this.stops(loan)
    this.closesIfUnused()
    if (loans.length > 0) this.input.changed()
    for (const { tell } of loans) tell({ kind: 'ended', reason })
  }

  private stops({ outlet, track }: Loan): void {
    track.stop()
    outlet.disconnect()
  }

  private closesIfUnused(): boolean {
    const { studio } = this
    if (this.loans.length > 0) return false
    this.studio = null
    this.said = null
    this.isBlocked = false
    this.limits = new WeakMap()
    studio?.over.abort()
    studio?.tap.close()
    // It answers no when it was closed already.
    studio?.context.close().catch(() => undefined)
    return true
  }
}
