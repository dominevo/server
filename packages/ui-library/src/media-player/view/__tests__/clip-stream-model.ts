/**
 * A clip that its camera streams, by the rules of the real hub: `media-clips/streamed-clip.ts` and
 * `recorded/clip-stream-feeder.ts` of the pipeline addon. It goes forward, and back only as far as is
 * kept. What it cannot do is refused before anything changes; every position, speed and `resume` is a
 * run from a keyframe; and after its last picture it takes nothing but a pause. Only what is ahead of what
 * was sent is waited for: a speed and a `resume` go on at once from there, and of what is before the
 * keyframe there nothing is left. While a position is waited for only its newest keyframe is held: what
 * came before that is gone, and a position there is refused.
 */
import type { HubMessage } from '@dominevo/types/media-protocol'
import { type Command, PICTURE_MS, type RecordedStream } from './recorded-rig'

export const KEYFRAME_MS = 1_000
/** The page has up to two seconds that were not drawn, and the hub keeps a little more. */
export const KEPT_MS = 3_000
const AHEAD_MS = 2_000
const TICK_MS = 20
const STEPS_MAX = 16

type Timer = ReturnType<typeof setTimeout>
type State = Extract<HubMessage, { t: 'state' }>['state']

export interface ClipStreamFacts {
  readonly durationMs: number
  /** Until a position ahead of what was sent is here. */
  readonly jumpMs: number
  /** See `HubModelOptions`. */
  readonly answersPosition: boolean
}

const numbered = (cmd: number | undefined): { readonly cmd?: number } =>
  cmd === undefined ? {} : { cmd }

const keyframeOf = (atMs: number): number => Math.floor(atMs / KEYFRAME_MS) * KEYFRAME_MS

/** A position that is not here yet, and how far the bytes are. */
interface Coming {
  readonly fromMs: number
  readonly toMs: number
  readonly startedAt: number
}

export class ClipStreamModel {
  private headMs: number | null = null
  private keptFromMs = 0
  private coming: Coming | null = null
  private runCmd: number | undefined
  private isLooking = true
  private waitingSteps = 0
  private waitingRate: number | undefined
  private isPaused = false
  private speed = 1
  private rateNow = 1
  private isOver = false
  private looking: Timer | null = null
  private playing: Timer | null = null
  private saidState: State = 'loading'

  constructor(
    private readonly pictures: RecordedStream,
    private readonly facts: ClipStreamFacts,
    /** Before the first run. */
    private readonly opened: () => void,
  ) {}

  open(atMs: number, cmd: number | undefined): void {
    this.goTo(atMs, cmd)
  }

  close(): void {
    this.stops()
    this.isOver = true
  }

  /** The provider ends it in the middle. */
  isLost(reason: 'source-lost' | 'failed'): void {
    this.close()
    this.pictures.say({ t: 'ended', stream: this.pictures.stream, reason, fallback: false })
  }

  cannot(command: Command): boolean {
    if (this.isOver) return command.t !== 'pause'
    switch (command.t) {
      case 'seek':
      case 'scrubCommit':
        return this.reachesBackToMs !== null && command.atMs < this.reachesBackToMs
      case 'step':
        return command.dir === -1
      case 'scrubStart':
      case 'scrubTo':
        return true
      default:
        return false
    }
  }

  hears(command: Command): void {
    if (this.isOver) return
    switch (command.t) {
      case 'seek':
      case 'scrubCommit':
        return this.goTo(command.atMs, command.cmd)
      case 'setRate':
        this.speed = command.rate
        return this.appliesRate(command.cmd)
      case 'pause':
        if (this.isPaused) return
        this.isPaused = true
        return this.appliesRate(undefined)
      case 'resume':
        if (!this.isPaused) return
        this.isPaused = false
        return this.appliesRate(command.cmd)
      case 'step':
        this.isPaused = true
        this.appliesRate(undefined)
        if (!this.isLooking) return this.stepsOnce()
        this.waitingSteps = Math.min(STEPS_MAX, this.waitingSteps + 1)
        return
      default:
    }
  }

  private goTo(atMs: number, cmd: number | undefined): void {
    this.waitingSteps = 0
    this.runCmd = cmd
    this.looksFor(atMs)
  }

  private looksFor(atMs: number): void {
    const { arrivedMs } = this
    this.stops()
    this.isLooking = true
    this.headMs = arrivedMs
    if (arrivedMs !== null && atMs <= arrivedMs) return this.lands(atMs)
    if (arrivedMs !== null) this.tells('loading')
    // The stream begins with the clip, wherever it is entered.
    const fromMs = arrivedMs ?? 0
    const toMs = Math.min(atMs, this.facts.durationMs)
    this.coming = { fromMs, toMs, startedAt: performance.now() }
    this.looking = setTimeout(() => this.lands(atMs), atMs > fromMs ? this.facts.jumpMs : 0)
  }

  /** The newest picture that is here. */
  private get arrivedMs(): number | null {
    const { coming } = this
    if (coming === null) return this.headMs
    const { fromMs, toMs, startedAt } = coming
    const part = Math.min(1, (performance.now() - startedAt) / Math.max(1, this.facts.jumpMs))
    return fromMs + (toMs - fromMs) * part
  }

  private get reachesBackToMs(): number | null {
    const { arrivedMs } = this
    if (arrivedMs === null) return null
    return this.coming === null ? this.keptFromMs : keyframeOf(arrivedMs)
  }

  private lands(askedMs: number): void {
    this.looking = null
    this.coming = null
    const { lastMs } = this
    const atMs = Math.min(lastMs, Math.floor(askedMs / PICTURE_MS) * PICTURE_MS)
    this.opened()
    this.keptFromMs = keyframeOf(atMs)
    this.headMs = atMs
    const isStill = this.rateNow === 0
    const { runCmd: cmd } = this
    this.runCmd = undefined
    this.pictures.plays(atMs, {
      ...{ source: 'clip', isStill, follow: 0, burst: (atMs - this.keptFromMs) / PICTURE_MS },
      ...{ rate: isStill ? this.speed : this.rateNow, ...numbered(cmd) },
    })
    this.tells(isStill ? 'paused' : 'playing')
    if (askedMs > lastMs) return this.ends()
    this.isLooking = false
    const { waitingRate, waitingSteps } = this
    this.waitingRate = undefined
    this.waitingSteps = 0
    this.appliesRate(waitingRate)
    for (let left = waitingSteps; left > 0; left -= 1) this.stepsOnce()
    if (this.rateNow !== 0 && !this.isLooking) this.goesOn(atMs)
  }

  private goesOn(fromMs: number): void {
    const { rateNow } = this
    const startedAt = performance.now()
    this.playing = setInterval(() => {
      const until = fromMs + (performance.now() - startedAt + AHEAD_MS) * rateNow
      while (this.headMs !== null && this.headMs + PICTURE_MS <= until) {
        if (this.headMs >= this.lastMs) return this.ends()
        this.headMs += PICTURE_MS
        this.keptFromMs = Math.max(this.keptFromMs, keyframeOf(this.headMs - KEPT_MS))
        this.pictures.follows(1, rateNow)
      }
    }, TICK_MS)
  }

  private stepsOnce(): void {
    if (this.headMs === null || this.headMs >= this.lastMs) return
    this.headMs += PICTURE_MS
    this.pictures.stands()
  }

  /** To stand still is done at once; to move is a run, and waits for one that is on its way. */
  private appliesRate(cmd: number | undefined): void {
    const rate = this.isPaused ? 0 : this.speed
    if (this.isLooking && rate !== this.rateNow && !this.facts.answersPosition) {
      // Only the last one is answered, and the run on its way is at its speed.
      this.rateNow = rate
      this.runCmd = cmd
      if (rate === 0) this.tells('paused')
      return
    }
    if (rate === this.rateNow || (rate !== 0 && this.isLooking)) {
      this.waitingRate = rate === this.rateNow ? undefined : cmd
      return
    }
    this.waitingRate = undefined
    this.rateNow = rate
    if (rate === 0) {
      if (this.playing !== null) clearInterval(this.playing)
      this.playing = null
      if (!this.isLooking) this.tells('paused')
      return
    }
    this.runCmd = cmd
    this.looksFor(this.headMs ?? 0)
  }

  private get lastMs(): number {
    return this.facts.durationMs - PICTURE_MS
  }

  private ends(): void {
    this.stops()
    this.isOver = true
    const { stream } = this.pictures
    this.pictures.say({ t: 'ended', stream, reason: 'clip-end', fallback: false })
  }

  private stops(): void {
    if (this.looking !== null) clearTimeout(this.looking)
    if (this.playing !== null) clearInterval(this.playing)
    this.looking = null
    this.playing = null
    this.coming = null
  }

  private tells(state: State): void {
    if (state === this.saidState) return
    this.saidState = state
    this.pictures.say({ t: 'state', stream: this.pictures.stream, state })
  }
}
