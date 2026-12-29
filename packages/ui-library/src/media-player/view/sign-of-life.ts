/** Whether a connection that is there still lives, and whether it is needed. */
import type { MediaConnection } from '../connection'

/** A tap on a connection that may be dead: no sign of life by then, and another one is made. */
export const SIGN_OF_LIFE_MS = 300
/** The most a dead connection may cost a tap, however far away the hub is. */
export const SIGN_OF_LIFE_MAX_MS = 1_500
/** Twice the way there and back. A way that was not measured yet may be a long one. */
export const signOfLifeWithin = (roundTripMs: number | null): number =>
  roundTripMs === null
    ? SIGN_OF_LIFE_MAX_MS
    : Math.min(SIGN_OF_LIFE_MAX_MS, Math.max(SIGN_OF_LIFE_MS, 2 * roundTripMs))

export interface SignOfLife {
  readonly ms: number
  /** After that time. */
  readonly isMissing: () => boolean
}

export function asksForSignOfLife(connection: MediaConnection, now: () => number): SignOfLife {
  const askedAt = now()
  connection.ping()
  return {
    ms: signOfLifeWithin(connection.roundTripMs),
    isMissing: () => connection.isOpen && connection.heardAt < askedAt,
  }
}

/** Views play on it: it is not given up for the sake of another one. */
export const isTaken = (connection: MediaConnection | null): boolean =>
  connection !== null && connection.isOpen && connection.openStreams > 0
