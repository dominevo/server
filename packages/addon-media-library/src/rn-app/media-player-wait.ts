/**
 * media-player-wait — when the picture is waiting for the file, and for how long it may. A platform
 * does not report every wait (iOS says nothing about the first load), so the proof that a picture runs
 * is its position moving: a player that should play and does not move is waiting, whatever it says.
 * A report of the player only makes the wait show sooner.
 *
 * Time is counted in ticks that say how long they took, never read from a clock: an app that slept
 * in the background did not wait all that time.
 */

/** A picture that has not begun, or whose player says it is buffering, waits after this long. */
export const WAIT_SHOWN_AFTER_MS = 500
/** A picture that ran and stopped moving without a word waits after this long. */
export const STALL_AFTER_MS = 2_000
/** A wait this long is given up: the person is asked instead of left in front of a black page. */
export const WAIT_LIMIT_MS = 30_000

/** A position this close to the last one is the same place: a jump lands a little off its target. */
const SAME_PLACE_MS = 200

export type WaitCause = 'open' | 'buffering' | 'stalled'
/** `running`: the picture moves. `rest`: it was paused, ended, left or sent to a TV meanwhile. */
export type WaitEnd = 'running' | 'rest'

export type WaitEvent =
  | { readonly kind: 'started'; readonly cause: WaitCause }
  | { readonly kind: 'ended'; readonly by: WaitEnd; readonly elapsedMs: number }
  | { readonly kind: 'exceeded'; readonly elapsedMs: number }

export interface PlayerWait {
  /** A new source was handed to the player. */
  readonly opened: () => void
  readonly buffering: (on: boolean) => void
  /** The position the player reports; only one that moved ends a wait. */
  readonly moved: (positionMs: number) => void
  /** The person (or the resume) jumped here: arriving is not yet running. */
  readonly jumped: (positionMs: number) => void
  /** `ms` passed while the picture should have been running. */
  readonly tick: (ms: number) => void
  /** Nothing should run now. */
  readonly rest: () => void
}

export function createPlayerWait(onEvent: (event: WaitEvent) => void): PlayerWait {
  let begun = false
  let reported = false
  let position: number | null = null
  let quietMs = 0
  /** How long the wait under way has lasted, or `null` when there is none. */
  let waitedMs: number | null = null

  const cause = (): WaitCause => (!begun ? 'open' : reported ? 'buffering' : 'stalled')
  const end = (by: WaitEnd): void => {
    quietMs = 0
    if (waitedMs === null) return
    const elapsedMs = waitedMs
    waitedMs = null
    onEvent({ kind: 'ended', by, elapsedMs })
  }
  return {
    opened: () => {
      end('rest')
      begun = false
      reported = false
      position = null
    },
    buffering: (on) => {
      reported = on
    },
    moved: (positionMs) => {
      const from = position
      if (from !== null && Math.abs(positionMs - from) < SAME_PLACE_MS) return
      position = positionMs
      if (from === null) return
      begun = true
      reported = false
      end('running')
    },
    jumped: (positionMs) => {
      position = positionMs
    },
    tick: (ms) => {
      if (waitedMs === null) {
        quietMs += ms
        const why = cause()
        if (quietMs < (why === 'stalled' ? STALL_AFTER_MS : WAIT_SHOWN_AFTER_MS)) return
        waitedMs = quietMs
        onEvent({ kind: 'started', cause: why })
        return
      }
      waitedMs += ms
      if (waitedMs < WAIT_LIMIT_MS) return
      const elapsedMs = waitedMs
      waitedMs = null
      quietMs = 0
      onEvent({ kind: 'exceeded', elapsedMs })
    },
    rest: () => end('rest'),
  }
}
