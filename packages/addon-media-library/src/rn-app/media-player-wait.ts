/**
 * media-player-wait — when the picture is waiting for the file, and for how long it may. A platform
 * does not report every wait (iOS says nothing about the first load), so the proof that a picture runs
 * is its position going on from the place it was asked to be at: a player that should play and does not
 * is waiting, whatever it says. A report of the player only makes the wait show sooner.
 *
 * A position far from that place is not where the picture is: iOS reports 0 once while the jump to the
 * start is under way, and the old place while a seek is. It ends no wait, and `moved` answers `null` so
 * the player neither shows nor writes it. Only a picture that steadily plays on there is there after all:
 * the player did not take the start or the seek, and a film that plays is never given up.
 *
 * Time is counted in ticks that say how long they took, never read from a clock: an app that slept
 * in the background did not wait all that time.
 */

/** A picture that has not begun, or whose player says it is buffering, waits after this long. */
export const WAIT_SHOWN_AFTER_MS = 500
/** A picture that ran and stopped moving without a word waits after this long. */
export const STALL_AFTER_MS = 2_000
/** A wait this long is not an ordinary one: it is told once, while it lasts. */
export const WAIT_LONG_MS = 5_000
/** A wait this long is given up: the person is asked instead of left in front of a black page. */
export const WAIT_LIMIT_MS = 30_000

/** A position this close to the last one is the same place: a jump lands a little off its target. */
const SAME_PLACE_MS = 200
/** How far before the asked place a jump may land. */
const LANDS_BEFORE_MS = 1_000
/**
 * How far off a landing may be and still be one: a file with few places to start from lands on the next
 * of them. Past the asked place it counts as arrived; this far before it, the title did resume.
 */
export const LANDS_WITHIN_MS = 30_000
/** The longest step between two reports of a picture that plays (at double speed too); more is a jump. */
const PLAYS_STEP_MS = 2_000
/** A picture that plays on this much away from the asked place did not take the jump: it runs there. */
export const PLAYS_ELSEWHERE_MS = 3_000

export type WaitCause = 'open' | 'buffering' | 'stalled'
/** `running`: the picture moves. `rest`: it was paused, ended, failed, left or sent to a TV meanwhile. */
export type WaitEnd = 'running' | 'rest'

interface WaitFacts {
  readonly cause: WaitCause
  /** The file had loaded: the player knew its length and its tracks. */
  readonly loaded: boolean
  readonly elapsedMs: number
}

export type WaitEvent =
  | ({ readonly kind: 'started' } & WaitFacts)
  /** Still waiting after `WAIT_LONG_MS`; said once per wait. */
  | ({ readonly kind: 'lasts' } & WaitFacts)
  | ({ readonly kind: 'ended'; readonly by: WaitEnd } & WaitFacts)
  | ({ readonly kind: 'exceeded' } & WaitFacts)

/**
 * Where a picture that runs is. `here`: it went on from the place asked for, or was asked for none.
 * `elsewhere`: it did not take the place asked for and plays on away from it; said once.
 */
export type PictureAt = 'here' | 'elsewhere'

export interface PlayerWait {
  /** A new source was handed to the player, to start at `startMs`. */
  readonly opened: (startMs: number) => void
  /** The file of the source loaded. */
  readonly loaded: () => void
  readonly isLoaded: () => boolean
  readonly buffering: (on: boolean) => void
  /** The position the player reports; `null` while it says nothing of where the picture is. */
  readonly moved: (positionMs: number) => PictureAt | null
  /** The loaded file starts here after all; the wait goes on counting. */
  readonly startsAt: (positionMs: number) => void
  /** The person jumped here: a wait under way has its whole time again. */
  readonly sought: (positionMs: number) => void
  /** `ms` passed while the picture should have been running. */
  readonly tick: (ms: number) => void
  /** Nothing should run now. */
  readonly rest: () => void
}

export function createPlayerWait(onEvent: (event: WaitEvent) => void): PlayerWait {
  let begun = false
  let fileLoaded = false
  let reported = false
  /** The place asked for, until the picture goes on from it. */
  let asked: number | null = 0
  /** How far past it the first report may be; past that the picture is elsewhere. */
  let landsAfterMs = LANDS_WITHIN_MS
  let position = 0
  /** Where a picture that was asked elsewhere still is, and how far it played on there. */
  let elsewhere: { readonly at: number; readonly playedMs: number } | null = null
  let quietMs = 0
  /** How long the wait under way has lasted, or `null` when there is none. */
  let waitedMs: number | null = null
  /** The part of it that counts towards the limit. */
  let countedMs = 0
  let toldLong = false
  /** Given up: nothing more is counted until something new runs or is asked for. */
  let gaveUp = false

  const cause = (): WaitCause => (!begun ? 'open' : reported ? 'buffering' : 'stalled')
  const facts = (elapsedMs: number): WaitFacts => ({
    cause: cause(),
    loaded: fileLoaded,
    elapsedMs,
  })
  const over = (): void => {
    waitedMs = null
    countedMs = 0
    quietMs = 0
    toldLong = false
  }
  const end = (by: WaitEnd): void => {
    gaveUp = false
    const elapsedMs = waitedMs
    const was = elapsedMs === null ? null : facts(elapsedMs)
    over()
    if (was !== null) onEvent({ kind: 'ended', by, ...was })
  }
  const ask = (ms: number, afterMs = LANDS_WITHIN_MS): void => {
    asked = ms
    landsAfterMs = afterMs
    position = ms
    elsewhere = null
  }
  const runs = (): void => {
    end('running')
    asked = null
    elsewhere = null
    begun = true
    reported = false
  }
  /** Whether a picture far from the asked place plays on there. A jump begins the count again. */
  const playsElsewhere = (at: number): boolean => {
    const step = elsewhere === null ? 0 : at - elsewhere.at
    const on = step >= 0 && step <= PLAYS_STEP_MS
    elsewhere = { at, playedMs: on ? (elsewhere?.playedMs ?? 0) + step : 0 }
    return elsewhere.playedMs >= PLAYS_ELSEWHERE_MS
  }
  return {
    opened: (startMs) => {
      end('rest')
      begun = false
      fileLoaded = false
      reported = false
      ask(startMs)
    },
    loaded: () => {
      fileLoaded = true
    },
    isLoaded: () => fileLoaded,
    buffering: (on) => {
      reported = on
    },
    moved: (at) => {
      if (asked !== null && (at < asked - LANDS_BEFORE_MS || at > asked + landsAfterMs)) {
        if (!playsElsewhere(at)) return null
        position = at
        runs()
        return 'elsewhere'
      }
      const step = at - position
      if (Math.abs(step) >= SAME_PLACE_MS) {
        position = at
        // Back, or further than a picture plays between two reports, is a landing: not yet running.
        if (step > 0 && step <= PLAYS_STEP_MS) runs()
      }
      return asked === null ? 'here' : null
    },
    startsAt: (ms) => ask(ms),
    sought: (ms) => {
      // A jump back: the place left behind is past the asked one and must not pass for a landing.
      const backMs = position - ms
      ask(ms, backMs > 0 ? Math.max(PLAYS_STEP_MS, Math.min(backMs, LANDS_WITHIN_MS)) : undefined)
      quietMs = 0
      countedMs = 0
    },
    tick: (ms) => {
      if (gaveUp) return
      if (waitedMs === null) {
        quietMs += ms
        if (quietMs < (cause() === 'stalled' ? STALL_AFTER_MS : WAIT_SHOWN_AFTER_MS)) return
        waitedMs = quietMs
        countedMs = quietMs
        onEvent({ kind: 'started', ...facts(waitedMs) })
        return
      }
      waitedMs += ms
      countedMs += ms
      if (countedMs >= WAIT_LIMIT_MS) {
        const was = facts(waitedMs)
        over()
        gaveUp = true
        onEvent({ kind: 'exceeded', ...was })
        return
      }
      if (toldLong || waitedMs < WAIT_LONG_MS) return
      toldLong = true
      onEvent({ kind: 'lasts', ...facts(waitedMs) })
    },
    rest: () => end('rest'),
  }
}
