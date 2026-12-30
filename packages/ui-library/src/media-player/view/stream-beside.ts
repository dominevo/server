/**
 * The second stream of a live view: another quality or another address, opened beside the one that is
 * shown and shown in its place once its picture is here. When it fails, the picture there is goes on.
 */
import type { MediaQuality } from '@dominevo/types/media-protocol'
import type { HubLink, MediaConnection } from '../connection'
import type { Appointments } from './appointments'
import type { Choosing } from './choosing'
import { START_PROFILE } from './climb'
import type { Climbing } from './climbing'
import type { QualityChoice } from './quality-choice'
import { type Failure, failureOf, verdictOf } from './reasons'
import type { ChangeCause, LiveSessionEvents } from './session-types'
import type { StreamFailure, ViewStream } from './view-stream'
import type { WakePass } from './wake-pass'

export interface BesideView {
  readonly link: Pick<HubLink, 'acquire'>
  readonly plan: Pick<Appointments, 'isAway' | 'askAgainIn'>
  readonly wanted: QualityChoice
  readonly wake: Pick<WakePass, 'lapse'>
  readonly climb: () => Climbing
  readonly choosing: () => Choosing
  readonly main: () => ViewStream | null
  /** The feed that has the screen. `undefined`: there is nothing to show it. */
  readonly activeFeed: () => number | null | undefined
  readonly isLive: () => boolean
  readonly isOver: () => boolean
  /** Another number: the view was opened anew since. */
  readonly attempt: () => number
  /** From now on the hub is asked for this quality. */
  readonly asksFor: (profile: MediaQuality) => void
  readonly streamOf: (connection: MediaConnection, profile: MediaQuality) => ViewStream | null
  /** The stream of the view, new, in the place of the one there is. */
  readonly attach: () => void
  readonly failed: (failure: Failure) => void
  readonly trouble: LiveSessionEvents['trouble']
}

export interface Beside {
  readonly stream: ViewStream
  readonly cause: ChangeCause
}

export class StreamBeside {
  private next: Beside | null = null

  constructor(private readonly view: BesideView) {}

  get now(): Beside | null {
    return this.next
  }

  close(): void {
    this.next?.stream.close()
    this.next = null
  }

  /** It is the stream of the view now. */
  takesOver(): void {
    this.next = null
  }

  change(profile: MediaQuality, cause: ChangeCause): void {
    const { view } = this
    if (view.isOver()) return
    const climb = view.climb()
    // Another address in the middle of a climb: it is tried from there.
    if (cause === 'new-address' && this.next?.cause === 'climb') climb.startsOver()
    this.close()
    if (cause === 'new-address') return void this.moveOver(profile)
    if (cause !== 'climb') view.asksFor(profile)
    const connection = view.main()?.connection
    if (connection === undefined) return
    if (!connection.hasRoom) {
      if (cause === 'climb') {
        if (profile !== START_PROFILE) return climb.over('held', 'stream-limit')
        climb.over('down', 'stream-limit')
        view.asksFor(profile)
      }
      // One stream at a time: the last picture stays meanwhile.
      return view.attach()
    }
    this.open(connection, profile, cause)
  }

  /** The stream that failed had taken the screen already: the one before it starts again. */
  keepShowing(): void {
    const main = this.view.main()
    const active = this.view.activeFeed()
    if (main !== null && active !== undefined && active !== main.feed.id) this.view.attach()
  }

  failed(failure: StreamFailure): void {
    const { stream, cause } = this.next ?? {}
    const main = this.view.main()
    const { reason, detail, leastMs } = failureOf(failure)
    if (cause === 'climb') return this.view.climb().over('did-not-start', detail, stream ?? null)
    this.next = null
    // The connection is gone for the stream that is shown as well: that one tells.
    if (failure.kind === 'lost' && main?.connection.isOpen === false) return
    // The picture that is shown goes on: at its old address, or in its old quality.
    if (cause === 'new-address' && stream?.profile === main?.profile) return this.keepShowing()
    if (cause === 'step-back') {
      return this.view.failed({ reason, detail: `step back: ${detail}`, leastMs })
    }
    this.qualityFailed(failure)
  }

  private async moveOver(profile: MediaQuality): Promise<void> {
    const { view } = this
    const attempt = view.attempt()
    const taken = await view.link.acquire()
    const main = view.main()
    if (attempt !== view.attempt() || view.isOver() || !taken.ok || main === null) return
    if (taken.connection === main.connection || view.plan.isAway('the picture')) return
    if (main.isShown && view.isLive()) return this.open(taken.connection, profile, 'new-address')
    view.attach()
  }

  private open(connection: MediaConnection, profile: MediaQuality, cause: ChangeCause): void {
    const stream = this.view.streamOf(connection, profile)
    if (stream === null) return
    this.next = { stream, cause }
    stream.open()
  }

  /** The picture goes on in the old quality meanwhile. */
  private qualityFailed(failed: StreamFailure): void {
    const { view } = this
    const { wanted, wake, plan } = view
    const main = view.main()
    const failure = failureOf(failed)
    const { reason, detail } = failure
    const mayAsk = failed.kind !== 'refused' || verdictOf(failed.refusal.reason) === 'failure'
    wanted.leastMs = mayAsk ? failure.leastMs : null
    if (main !== null) view.asksFor(main.profile)
    // The stream that failed had taken the screen already.
    if (main === null || view.activeFeed() !== main.feed.id) return view.failed(failure)
    // They have a picture. What asks for the quality from now on is the view, not the person.
    wake.lapse()
    if (!mayAsk) return
    const againInMs = wanted.nextPause(failure.leastMs)
    view.trouble({ reason, detail, failures: 1, againInMs })
    plan.askAgainIn(againInMs, () => view.choosing().asks())
  }
}
