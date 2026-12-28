/**
 * When a view goes to the other transport, by itself and for as long as it is open. What the other
 * transport could not do better is no reason: a codec, a right that is missing, a sleeping camera.
 */
import type { MediaRefusalWord } from '@dominevo/types/media-protocol'
import type { ConnectionEnd, LinkFailure } from '../connection'

export type FallbackReason =
  | LinkFailure
  | 'no-media-source'
  | 'no-picture'
  | 'buffer-error'
  | 'stalls'
  | 'connection-lost'
  /** The hub said that the other transport can. */
  | 'hub-asked'
  | 'sound'
  | 'talk'
  | 'picture-in-picture'
  /** Recordings, clips, or another command this player does not have yet. */
  | 'command'

export const STALLS_MAX = 3
export const LOSSES_MAX = 2
/** The stream of a frozen picture is opened again once in a minute; the second time it is over. */
export const FREEZES_MAX = 2
/** A picture that stands still for so long will not move by itself. */
export const FROZEN_MS = 4_000
/** Whatever is being tried by then: before the watchdog of the WebRTC view (10 s) would act. */
export const GIVE_UP_FROZEN_MS = 9_500
const IN_MS = 60_000

/** Something that is borne a few times a minute. */
export class Strikes {
  private times: readonly number[] = []
  constructor(private readonly max: number) {}

  /** @returns whether it was once too often. */
  strike(now: number): boolean {
    this.times = [...this.times.filter((at) => now - at < IN_MS), now]
    return this.times.length >= this.max
  }
}

/** Ends that are not a fault: connect again and go on, and say nothing. */
export const isQuietEnd = (end: ConnectionEnd): boolean =>
  end === 'access-changed' || end === 'ids-used-up' || end === 'normal'

/** An old connection may not know a camera that was added, or shared, since. */
export const OLD_CONNECTION_MS = 30_000
export const isStaleAnswer = (reason: MediaRefusalWord, connectionAgeMs: number): boolean =>
  reason === 'not-found' && connectionAgeMs > OLD_CONNECTION_MS
