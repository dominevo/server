/**
 * When the live picture is asked for in the quality the person chose, or for the size the view has now:
 * not while another stream is on its way, nor while the page is away, nor in a recording.
 */
import type { MediaQuality } from '@dominevo/types/media-protocol'
import type { Appointments } from './appointments'
import type { QualityChoice } from './quality-choice'
import type { ViewStream } from './view-stream'

export interface ChoosingView {
  readonly wanted: QualityChoice
  readonly plan: Pick<Appointments, 'isAsking' | 'isAway' | 'askAgainIn'>
  readonly main: () => ViewStream | null
  /** Asked of the hub for that one. */
  readonly profile: () => MediaQuality
  /** Another stream is being opened beside it. */
  readonly hasNext: () => boolean
  readonly isLive: () => boolean
  readonly isOver: () => boolean
  readonly goesTo: (quality: MediaQuality) => void
}

export class Choosing {
  constructor(private readonly view: ChoosingView) {}

  /** What plays is not what was chosen. */
  get isMissing(): boolean {
    const { wanted, profile, main } = this.view
    return wanted.isMissing(profile(), main())
  }

  /** The view is drawn in another size. The hub hears of it when that changes what it would do. */
  resized(): void {
    if (!this.view.isOver()) this.view.wanted.resized(() => this.fitsView())
  }

  fitsView(): void {
    const { wanted, plan, main, hasNext, isOver } = this.view
    const shown = main()
    // Whatever is on its way is looked at when it is shown.
    if (isOver() || shown?.isShown !== true || hasNext()) return
    if (plan.isAsking || !wanted.isOfOldSize(shown)) return
    wanted.leastMs = 0
    this.asks()
  }

  asks(): void {
    const { wanted, plan, main, isLive, goesTo } = this.view
    if (!isLive() || plan.isAway(() => this.asks())) return
    // Without a picture that one comes first, and the choice after it.
    const { quality } = wanted
    if (main()?.isShown !== true || (quality === 'auto' && !this.isMissing)) return
    goesTo(quality)
  }

  /** The picture came back in another quality than the chosen one. */
  asksLater(): void {
    const { wanted, plan, hasNext, isLive } = this.view
    const { leastMs } = wanted
    if (!isLive()) return
    if (leastMs === null || !this.isMissing) return
    if (hasNext() || plan.isAsking) return
    plan.askAgainIn(wanted.nextPause(leastMs), () => this.asks())
  }
}
