/**
 * Where the sound of a stream without pictures is, for the sink that plays it: the place a picture
 * would have on the screen. It runs by the clock of the page, a little behind what arrived, so that a
 * frame is here before it is due; it never stands and never steps back.
 */
import type { PictureMoment } from './sound-sink'
import type { PicturePart } from './timeline'

/** Sound that is here beyond the moment: what an element needs to start and not to run dry. */
export const SOUND_BEHIND_MS = 160
/** What sound that arrives in bursts may be held back beyond that. */
export const SOUND_HOLD_MAX_MS = 400
/** The quickest arrival of this long is the measure: a camera's clock is not the page's. */
const WATCHED_MS = 10_000
/** Further off it is another place, and is gone to at once. */
const JUMP_MS = 1_000
/** So far back it is another clock. Less is the same sound, badly timed. */
const BACK_MS = 1_000
/** Nobody hears that. */
const SLEW = 0.05
const RIGHT_MS = 5

interface Arrival {
  readonly at: number
  /** The clock of the page against that of the stream. */
  readonly offsetMs: number
}

export class SoundClock {
  private count = 0
  private part: PicturePart | null = null
  private arrivals: readonly Arrival[] = []
  private newestMs = 0
  private heldMs = 0
  private position: { readonly timeMs: number; readonly at: number; readonly rate: number } | null =
    null

  constructor(private readonly now: () => number) {}

  /** Another stream: its frames have a place of their own. */
  begins(): PicturePart {
    const part = this.another()
    this.follows(part)
    return part
  }

  /** The place of a stream that is tried: the clock stays with the one it follows. */
  another(): PicturePart {
    this.count += 1
    return { feed: this.count }
  }

  /** From here on the clock is that of this stream. */
  follows(part: PicturePart): void {
    this.part = part
    this.arrivals = []
    this.position = null
    this.heldMs = 0
  }

  /** A frame of the stream is here. */
  arrived(part: PicturePart, timeMs: number): void {
    if (part !== this.part) return
    const at = this.now()
    const isOther = this.arrivals.length > 0 && timeMs < this.newestMs - BACK_MS
    const kept = isOther ? [] : this.arrivals.filter((one) => at - one.at < WATCHED_MS)
    if (isOther) this.position = null
    this.newestMs = timeMs
    this.arrivals = [...kept, { at, offsetMs: at - timeMs }]
  }

  /** The sound arrives so much too late. `null`: it does not matter any more. */
  hold(ms: number | null): void {
    this.heldMs = ms === null ? 0 : Math.min(SOUND_HOLD_MAX_MS, this.heldMs + Math.max(0, ms))
  }

  /** `null`: nothing of the stream arrived yet. */
  get moment(): PictureMoment | null {
    const { part, arrivals } = this
    if (part === null || arrivals.length === 0) return null
    const at = this.now()
    const offsetMs = Math.min(...arrivals.map((one) => one.offsetMs))
    const targetMs = at - offsetMs - SOUND_BEHIND_MS - this.heldMs
    const before = this.position
    if (before === null) return this.at(part, targetMs, at, 1)
    const passedMs = at - before.at
    if (passedMs <= 0) return { part, timeMs: before.timeMs, rate: before.rate }
    const offMs = targetMs - (before.timeMs + passedMs)
    if (Math.abs(offMs) > JUMP_MS) return this.at(part, targetMs, at, 1)
    if (Math.abs(offMs) <= RIGHT_MS) return this.at(part, before.timeMs + passedMs, at, 1)
    const stepMs = Math.sign(offMs) * Math.min(Math.abs(offMs), passedMs * SLEW)
    return this.at(part, before.timeMs + passedMs + stepMs, at, 1 + Math.sign(offMs) * SLEW)
  }

  private at(part: PicturePart, timeMs: number, at: number, rate: number): PictureMoment {
    this.position = { timeMs, at, rate }
    return { part, timeMs, rate }
  }
}
