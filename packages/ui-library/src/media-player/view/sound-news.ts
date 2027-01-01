/** What a view says of its sound: whether it is heard, why not, and how it went. */
import { NO_TALLY, type SoundTally } from '../sink'

/**
 * `muted`: none is asked for. `waiting`: it is on its way. `heard`: it comes out of the element.
 * `blocked`: the browser wants a touch in the page first; the next one, or the next `setMuted(false)`,
 * tries again. `silent`: none is sent, or none that can be played, `reason` says why; it may come back by
 * itself. `failed`: the element broke or cannot keep up, and the view makes another one in a while.
 * `ended`: the view is over.
 */
export type SoundState = 'muted' | 'waiting' | 'heard' | 'blocked' | 'silent' | 'failed' | 'ended'

/** From one unmuting to the next: enough for one line in the log. */
export interface SoundReport extends SoundTally {
  /** From the start of the view. `null`: sound was never asked for. */
  readonly askedMs: number | null
  /** From then to the first sound. `null`: there was none. */
  readonly heardAfterMs: number | null
  /** Sound against the picture, as last seen; positive: the sound is ahead. */
  readonly offsetMs: number | null
  /** Times the sound started again to be at the picture. */
  readonly restarts: number
  /**
   * So much further behind the newest picture than usual the view plays now, for a line that brings
   * pictures and sound in bunches. `null`: nothing says.
   */
  readonly heldMs: number | null
  /** Such bunches since the view began, and the latest of them. */
  readonly lateBunches: number
  readonly longestLateMs: number
}

export interface SoundNews {
  readonly state: SoundState
  /**
   * Why it is `silent`: the hub's own word, `no-track` (the camera has none), `no-picture`, `codec`,
   * `no config` or `no usable config`. Why it `failed`: `cannot keep up`, or what the element said.
   */
  readonly reason: string | null
  /** The camera has sound that can be asked for. `null`: the hub has not said yet. */
  readonly isThere: boolean | null
  /** The hub sends sound at all. `false`: it is an older one, and `isThere` says nothing of the camera. */
  readonly isServed: boolean | null
  readonly report: SoundReport
  /** Said again by the clock: only the report is news. Once a minute at most, while sound is on. */
  readonly isAgain?: boolean
}

/** What the hub said last of the sound of a stream. */
export interface SoundWord {
  /** `null`: nothing yet. */
  readonly isThere: boolean | null
  /** Is it being sent. `null`: not said yet. */
  readonly isSent: boolean | null
  readonly reason: string | null
}

/** Only `no-track` says that there is none: at another speed, or unasked, there may be some. */
export const heardOf = (
  { isThere }: SoundWord,
  { on, reason }: { readonly on: boolean; readonly reason: string | null },
): SoundWord => ({ isThere: on || (reason === 'no-track' ? false : isThere), isSent: on, reason })

export const NO_SOUND_YET: SoundReport = {
  askedMs: null,
  heardAfterMs: null,
  offsetMs: null,
  restarts: 0,
  heldMs: null,
  lateBunches: 0,
  longestLateMs: 0,
  ...NO_TALLY,
}
