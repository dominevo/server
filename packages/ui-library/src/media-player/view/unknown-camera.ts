/**
 * No right, no such camera, or a hub that does not know it yet: a new connection may tell. It is asked
 * on another one, seldom, and never at the cost of the other views of the page.
 */
import type { HubLink, MediaConnection } from '../connection'
import { type Failure, isStaleAnswer, UNKNOWN_LEAST_MS } from './reasons'
import { isTaken } from './sign-of-life'

export interface UnknownCameraInput {
  readonly link: Pick<HubLink, 'giveUp'>
  readonly now: () => number
  /** At once, and the person is told that it is tried. */
  readonly asksNow: () => void
  readonly attaches: () => void
  readonly ends: () => void
  /** After a while that grows. */
  readonly later: (failure: Failure, run: () => void) => void
}

const NOT_KNOWN: Failure = {
  reason: 'refused',
  detail: 'not-found',
  leastMs: UNKNOWN_LEAST_MS,
}

export class UnknownCamera {
  private askedAgain = false
  /** Its hub does not know the camera, and never will on this connection. */
  private on: MediaConnection | null = null
  private stopWaitingForEnd: (() => void) | null = null

  constructor(private readonly input: UnknownCameraInput) {}

  /** The hub said so on this connection. */
  said(connection: MediaConnection): void {
    this.on = connection
    this.stopWaitingForEnd = connection.onEnd(() => this.input.attaches())
    const isStale = isStaleAnswer('not-found', this.input.now() - connection.since)
    if (!this.askedAgain && isStale && !isTaken(connection)) {
      this.askedAgain = true
      return this.input.asksNow()
    }
    this.input.ends()
    // The page may have gone on to something else when it heard that.
    if (this.on === connection) this.asksOnAnother()
  }

  /** A person asks. */
  startOver(): void {
    this.askedAgain = false
  }

  /** Another attempt begins. */
  leaves(): void {
    const { on } = this
    this.close()
    if (on?.isOpen === true && !isTaken(on)) this.input.link.giveUp(on)
  }

  /** Nothing is asked after it, also where the page closed as it heard of the end. */
  close(): void {
    this.stopWaitingForEnd?.()
    this.stopWaitingForEnd = null
    this.on = null
  }

  private asksOnAnother(): void {
    this.input.later(NOT_KNOWN, () => {
      // Other views play on it, and are not cut for this one.
      if (isTaken(this.on)) return this.asksOnAnother()
      this.input.attaches()
    })
  }
}
