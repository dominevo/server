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
  /** The speed that would be enough for this stream. */
  readonly enoughKbps: number
  /** Looked for beyond that. Absent: no more than is enough. */
  readonly wantedKbps?: number
  /** @param roomKbps what is left for this stream. */
  readonly then: (roomKbps: number) => void
}

/**
 * What the link proved to one stream on "Automatic" (D1316), live or recorded: the newest speed that
 * was measured, without what the other streams of the connection need, and when to measure again.
 */
export class LinkProof {
  private proof: Measured | null = null
  private cancelProbe: (() => void) | null = null
  /** What was measured until then was too much to believe. */
  private doubtedAt = -Infinity

  constructor(private readonly context: LinkProofContext) {}

  /** `null`: nothing is believed. */
  get kbps(): number | null {
    return this.proof?.kbps ?? null
  }

  get isFresh(): boolean {
    return this.proof !== null && this.now - this.proof.at <= PROVEN_FOR_MS
  }

  /** The link did not keep up: what it proved before does not count. */
  doubt(): void {
    this.proof = null
    this.doubtedAt = this.now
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
    if (this.proof !== null && this.now - this.proof.at <= PROVEN_FOR_MS / 2) return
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
    if (measured.at <= Math.max(this.proof?.at ?? -Infinity, this.doubtedAt)) return false
    this.proven(measured)
    return true
  }

  climbIfProven(): void {
    const { controller } = this.context
    if (controller.climbHold?.code === 'capacity') controller.tick(this.now)
  }

  ask({ enoughKbps, wantedKbps = enoughKbps, then }: ProofRequest): void {
    const { probe, stream, othersKbps } = this.context
    this.cancelProbe = probe.ask({
      stream,
      wantedKbps: wantedKbps + othersKbps(),
      done: (kbps) => {
        this.cancelProbe = null
        const room = this.proven({ kbps, at: this.now })
        probe.judged(room >= enoughKbps)
        then(room)
      },
    })
  }

  /** Nobody waits for an answer any more. */
  close(): void {
    this.cancelProbe?.()
    this.cancelProbe = null
  }

  private proven({ kbps, at }: Measured): number {
    const room = Math.max(1, kbps - this.context.othersKbps())
    this.proof = { kbps: room, at }
    this.tell()
    return room
  }

  private get now(): number {
    return this.context.clock.now()
  }
}
