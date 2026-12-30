/**
 * The one climb of a view on "Automatic", where the hub does not decide it: tried once, up or down, and
 * stepped back from when the larger picture stalls.
 */
import type { CamProfile } from '@dominevo/types'
import type { Later } from './appointments'
import { type ClimbReport, climbReport, climbTarget } from './climb'
import { decidesItself } from './quality-choice'
import type { LiveSessionInput } from './session-types'
import type { ViewStream } from './view-stream'

export interface ClimbingView {
  readonly input: Pick<LiveSessionInput, 'measureLink' | 'surfacePx' | 'events'>
  readonly main: () => ViewStream | null
  /** The stream that is being climbed to, beside the one that is shown. */
  readonly next: () => ViewStream | null
  /** "Automatic" is chosen, and the view is live. */
  readonly mayClimb: () => boolean
  readonly isLive: () => boolean
  readonly isOver: () => boolean
  readonly isAway: (later: Later) => boolean
  readonly goesTo: (profile: CamProfile) => void
  /** The other stream is not wanted any more. */
  readonly staysOnMain: () => void
  /** From the start of the view. */
  readonly since: (at: number) => number
  readonly now: () => number
}

export class Climbing {
  /** `none`: not tried. `over`: held, failed or stepped back, and not tried again. */
  private stage: 'none' | 'trying' | 'up' | 'over' = 'none'
  private askedAt = 0
  private mbps: number | null = null

  constructor(private readonly view: ClimbingView) {}

  get isUp(): boolean {
    return this.stage === 'up'
  }

  /** It may be tried again. */
  startsOver(): void {
    this.stage = 'none'
  }

  /** What it was measured for is gone. */
  isInterrupted(): void {
    if (this.stage === 'trying') this.stage = 'none'
  }

  isGivenUp(): void {
    if (this.stage === 'trying') this.stage = 'over'
  }

  /** A picture is shown: it climbs from there, if it has not yet. */
  from(shown: ViewStream): void {
    if (!this.view.mayClimb() || this.stage !== 'none' || decidesItself(shown.connection)) return
    void this.tries(shown)
  }

  async tries(from: ViewStream): Promise<void> {
    const { view } = this
    this.stage = 'trying'
    const mbps = await view.input.measureLink().catch(() => undefined)
    if (view.isOver() || this.stage !== 'trying') return
    const main = view.main()
    const measuresAgain = (): void => {
      const shown = view.main()
      if (shown?.isShown === true) this.from(shown)
    }
    if (!view.isLive() || view.isAway(measuresAgain)) {
      this.stage = 'none'
      return
    }
    if (main !== from || from.picture === null) {
      this.stage = 'none'
      // Another stream of the view was shown meanwhile, and did not ask while this one did.
      if (main !== from && main?.isShown === true) this.from(main)
      return
    }
    const surfacePx = view.input.surfacePx()
    const target = climbTarget({ picture: from.picture, surfacePx, mbps })
    this.mbps = target.mbps
    this.askedAt = view.now()
    if (target.to === null) return this.over('held', target.hold)
    // The hub was asked for that already, and has a reason to serve another one.
    if (target.to === from.profile) return this.over('held', 'nothing-better')
    view.goesTo(target.to)
  }

  over(
    outcome: ClimbReport['outcome'],
    detail: string | null,
    stream: ViewStream | null = this.view.next(),
  ): void {
    const { view, mbps, askedAt } = this
    this.stage = outcome === 'up' ? 'up' : 'over'
    const end = { outcome, detail, mbps, stream, askedAt, now: view.now() }
    view.input.events.climbed(climbReport(end, view.since))
    if (view.next() !== null) view.staysOnMain()
  }
}
