import { ADAPTIVE_TICK_MS } from '../webrtc/adaptive-config.js'
import type { AdaptiveController } from '../webrtc/adaptive-controller.js'
import type { ClimbHold } from '../webrtc/climb-hold.js'
import type { LinkProbe, Measured } from './link-probe.js'
import type { SessionClock } from './session-clock.js'

/** What the link proved is believed for so long. */
const PROVEN_FOR_MS = 10_000

export interface LinkProofContext {
  readonly stream: number
  readonly controller: Pick<AdaptiveController, 'climbHold' | 'onCapacity' | 'tick'>
  readonly probe: LinkProbe
  /** What the other streams of the connection need. */
  readonly othersKbps: () => number
  readonly clock: SessionClock
  /** A step is on its way: nothing above it is wanted. */
  readonly isMoving: () => boolean
}

export interface ProofRequest {
  /** The speed that would be enough for this stream, asked when the link was measured. */
  readonly enoughKbps: () => number
  /** Looked for: everything on the connection together. Asked for as long as it is measured. */
  readonly wantedKbps: () => number
  /** @param roomKbps what is left for this stream. */
  readonly then: (roomKbps: number) => void
}

/**
 * What the link proved to one stream on "Automatic" (D1316), live or recorded: the newest speed that
 * was measured, without what the other streams of the connection need, and when to measure again.
 */
export class LinkProof {
  private measured: Measured | null = null
  /** What of it is left for this stream. */
  private roomKbps: number | null = null
  private cancelProbe: (() => void) | null = null
  /** What was measured until then was too much to believe. */
  private doubtedAt = -Infinity

  constructor(private readonly context: LinkProofContext) {}

  /** `null`: nothing is believed. */
  get kbps(): number | null {
    return this.roomKbps
  }

  get isFresh(): boolean {
    return this.measured !== null && this.now - this.measured.at <= PROVEN_FOR_MS
  }

  /** The link did not keep up: what it proved before does not count. */
  doubt(): void {
    this.measured = null
    this.roomKbps = null
    this.doubtedAt = this.now
  }

  /** The other streams may need more than when it was measured, or less. */
  recount(): void {
    if (this.measured !== null) this.roomKbps = this.roomOf(this.measured)
  }

  /** The ladder hears what is proven. */
  tell(): void {
    this.context.controller.onCapacity({
      rembKbps: null,
      probeKbps: this.kbps,
      probeFresh: this.isFresh && !this.context.isMoving(),
    })
  }

  /** Asks the link when nothing but its speed is missing, so that the climb is not later for it. */
  whenDue(ask: (hold: ClimbHold) => void): void {
    const { controller, probe, isMoving } = this.context
    const hold = controller.climbHold
    if (hold === null || isMoving() || this.cancelProbe !== null) return
    if (this.measured !== null && this.now - this.measured.at <= PROVEN_FOR_MS / 2) return
    const soon = (hold.requiredHealthyMs ?? 0) - (hold.healthyForMs ?? 0) <= ADAPTIVE_TICK_MS
    const waits = hold.code === 'capacity' || hold.code === 'cooldown' || hold.code === 'warming'
    if (!waits || !soon) return
    if (this.takeMeasured()) return this.climbIfProven()
    if (probe.mayRepeat) ask(hold)
  }

  /** What another stream found out about the link is as good as an own probe. */
  takeMeasured(): boolean {
    const { measured } = this.context.probe
    if (measured === null || this.now - measured.at > PROVEN_FOR_MS) return false
    if (measured.at <= Math.max(this.measured?.at ?? -Infinity, this.doubtedAt)) return false
    this.proven(measured)
    return true
  }

  climbIfProven(): void {
    const { controller } = this.context
    if (controller.climbHold?.code === 'capacity') controller.tick(this.now)
  }

  ask({ enoughKbps, wantedKbps, then }: ProofRequest): void {
    const { probe, stream } = this.context
    this.cancelProbe = probe.ask({
      stream,
      get wantedKbps() {
        return wantedKbps()
      },
      done: (kbps) => {
        this.cancelProbe = null
        const room = this.proven({ kbps, at: this.now })
        probe.judged(room >= enoughKbps())
        then(room)
      },
    })
  }

  /** Nobody waits for an answer any more. */
  close(): void {
    this.cancelProbe?.()
    this.cancelProbe = null
  }

  private proven(measured: Measured): number {
    const room = this.roomOf(measured)
    this.measured = measured
    this.roomKbps = room
    this.tell()
    return room
  }

  private roomOf({ kbps }: Measured): number {
    return Math.max(1, kbps - this.context.othersKbps())
  }

  private get now(): number {
    return this.context.clock.now()
  }
}
