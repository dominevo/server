/**
 * Why a view is not shown here. Two kinds go to the other transport: what this system cannot do, and
 * what this player does not have yet. A failure is neither: the view stays and tries again, and the
 * types keep it out of the way to the other transport.
 */
import type { MediaRefusalWord } from '@dominevo/types/media-protocol'
import type { ConnectionEnd, LinkFailure, LinkLimit } from '../connection'
import type { Refusal, StreamFailure } from './view-stream'

/** Known before a stream is opened. */
export type SystemLimit = LinkLimit | 'no-media-source'

/** Asked for by a person, and not built here yet. */
export type MissingFunction =
  | 'sound'
  | 'talk'
  | 'picture-in-picture'
  /** Clips, the recording of the live picture, or another command. */
  | 'command'
  /** One that also steps down on a weak link. */
  | 'automatic-quality'

export type HandOverReason = SystemLimit | MissingFunction

/** What is tried again, here, for as long as the view is open. */
export type FailureReason =
  | LinkFailure
  | 'connection-lost'
  | 'no-picture'
  | 'frozen'
  | 'buffer-error'
  /** The camera sends nothing to the hub, or is switched off: the hub has one word for both. */
  | 'no-source'
  | 'busy'
  /** The hub said no with a word this player does not know. */
  | 'refused'

export interface Failure {
  readonly reason: FailureReason
  readonly detail: string | null
  /** The hub is not asked again before that. */
  readonly leastMs: number
}

/** A picture that stands still for so long will not move by itself. */
export const FROZEN_MS = 4_000
/** A hub that is full is asked slowly from the first time on. */
export const BUSY_LEAST_MS = 10_000
/** A camera the hub does not know: it may, after a restart, and costs a new connection each time. */
export const UNKNOWN_LEAST_MS = 30_000

type Verdict = 'failure' | 'final' | 'asleep' | 'missing'

/** What to do with a "no" of the hub. */
export function verdictOf(reason: MediaRefusalWord): Verdict {
  switch (reason) {
    case 'command-unsupported':
      return 'missing'
    case 'battery-asleep':
    case 'battery-unavailable':
      return 'asleep'
    case 'scope':
    case 'not-found':
    case 'revoked':
    case 'invalid':
    case 'expired':
    case 'codec-unsupported':
    case 'bad-request':
      return 'final'
    default:
      return 'failure'
  }
}

/**
 * The person may not see this camera: nothing of it may stay on the screen. The hub says `not-found` for
 * one out of their reach, as for one that is gone or that it does not know yet.
 */
export const isDenied = (reason: MediaRefusalWord): boolean =>
  reason === 'not-found' || reason === 'scope' || reason === 'revoked'

function failureOfRefusal({ reason, retryAfterS }: Refusal): Failure {
  const askedMs = (retryAfterS ?? 0) * 1000
  switch (reason) {
    case 'busy':
    case 'capacity':
    case 'rate-limited':
      return { reason: 'busy', detail: reason, leastMs: Math.max(BUSY_LEAST_MS, askedMs) }
    case 'source-unavailable':
    case 'producer-failed':
      return { reason: 'no-source', detail: reason, leastMs: askedMs }
    default:
      return { reason: 'refused', detail: reason, leastMs: askedMs }
  }
}

export function failureOf(failure: StreamFailure): Failure {
  switch (failure.kind) {
    case 'refused':
      return failureOfRefusal(failure.refusal)
    case 'ended':
      return { reason: 'no-source', detail: failure.reason, leastMs: 0 }
    case 'late':
      return { reason: 'no-picture', detail: failure.detail, leastMs: 0 }
    case 'lost':
      return { reason: 'connection-lost', detail: failure.end, leastMs: 0 }
  }
}

/** Ends that are not a fault: connect again and go on, and say nothing. */
export const isQuietEnd = (end: ConnectionEnd): boolean =>
  end === 'access-changed' || end === 'ids-used-up' || end === 'normal'

/** An old connection may not know a camera that was added, or shared, since. */
export const OLD_CONNECTION_MS = 30_000
export const isStaleAnswer = (reason: MediaRefusalWord, connectionAgeMs: number): boolean =>
  reason === 'not-found' && connectionAgeMs > OLD_CONNECTION_MS
