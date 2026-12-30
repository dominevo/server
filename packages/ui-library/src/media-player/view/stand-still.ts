/**
 * What a view does when its picture stands still: a clip and a recording have their own rules, and a live
 * one goes back to the smaller picture first, and is opened again when that does not help.
 */
import type { StandingPicture } from '../sink'
import type { Appointments } from './appointments'
import type { Climbing } from './climbing'
import { decidesItself } from './quality-choice'
import { FROZEN_MS } from './reasons'
import type { Beside } from './stream-beside'
import type { ViewClip } from './view-clip'
import type { ViewStream } from './view-stream'
import type { ViewTimeline } from './view-timeline'

export interface StandingView {
  readonly plan: Pick<Appointments, 'isHidden'>
  readonly isOver: () => boolean
  readonly clip: () => Pick<ViewClip, 'standing'> | null
  readonly main: () => ViewStream | null
  /** The stream beside it. */
  readonly next: () => Beside | null
  readonly time: Pick<ViewTimeline, 'isRecorded' | 'isGoingLive' | 'standing'>
  readonly climb: Pick<Climbing, 'isUp' | 'over' | 'isGivenUp'>
  /** It is no stall. */
  readonly excuse: () => void
  /** To the smaller picture, beside the one that stands. */
  readonly stepsBack: () => void
  readonly isFrozen: () => void
}

export class StandStill {
  constructor(private readonly view: StandingView) {}

  /** Told all the time while the picture stands still. */
  stands(feed: number, { forMs, isNew }: StandingPicture): void {
    const { plan, time, isOver, clip, main, excuse } = this.view
    if (plan.isHidden || isOver()) return
    const shown = clip()
    if (shown !== null) return shown.standing(feed, forMs)
    // The hub said what the picture waits for.
    if ((main()?.waitingFor ?? null) !== null) return excuse()
    if (time.isRecorded) return time.standing(forMs)
    if (time.isGoingLive) return excuse()
    if (isNew) return this.stalled(feed)
    if (forMs >= FROZEN_MS) this.frozen(feed)
  }

  private frozen(feed: number): void {
    const { climb } = this.view
    const main = this.view.main()
    const next = this.view.next()
    // A new stream is on its way already.
    if (main?.isShown !== true || main.feed.id !== feed || next?.cause === 'step-back') return
    if (next?.cause === 'climb') climb.over('did-not-start', 'frozen')
    else climb.isGivenUp()
    this.view.isFrozen()
  }

  private stalled(feed: number): void {
    const { climb } = this.view
    const main = this.view.main()
    // While a stream is opened again the silence is explained, and has its own deadline.
    if (main === null || !main.isShown || main.feed.id !== feed) return
    if (this.view.next()?.cause === 'step-back') return
    // One without a smaller picture to go to is left alone: it moves again, or it is frozen.
    if (!climb.isUp || decidesItself(main.connection)) return
    climb.over('stalled', null, main)
    this.view.stepsBack()
  }
}
