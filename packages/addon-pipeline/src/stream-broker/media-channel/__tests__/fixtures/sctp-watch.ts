import { isObject } from '../../../webrtc/peer-identity/werift-structures.js'
import type { WeriftModule, WeriftSessionDescription } from '../../../webrtc/werift-types.js'
import { peerInternalsOf } from '../../werift-internals.js'

/** What the senders of the data channels did since they were asked last. */
export interface SctpSeen {
  /** Times the retransmission timer ran out: nothing moved for a whole timeout before each. */
  readonly timeouts: number
  /** Times a loss was repaired without waiting for the timer. */
  readonly fastRecoveries: number
  /** The longest time nothing new was confirmed while something was on its way. */
  readonly stoodMaxMs: number
  /** The timeouts that were waited for, in the order they ran out. */
  readonly timeoutsMs: readonly number[]
}

/** The sender of an association, as far as this looks into it. */
interface Sender {
  readonly congestion: { readonly fastRecoveryExit?: unknown }
  readonly rtt: { readonly rto: number; updateRto: (roundTrip: number) => void }
  readonly sender: { timer3Expired: () => void; readonly lastSackedTsn: number }
  readonly outbound: { readonly flightSize: number }
}

const isSender = (value: unknown): value is Sender =>
  isObject(value) &&
  isObject(value.congestion) &&
  isObject(value.rtt) &&
  typeof value.rtt.rto === 'number' &&
  typeof value.rtt.updateRto === 'function' &&
  isObject(value.sender) &&
  typeof value.sender.timer3Expired === 'function' &&
  typeof value.sender.lastSackedTsn === 'number' &&
  isObject(value.outbound) &&
  typeof value.outbound.flightSize === 'number'

const LOOK_EVERY_MS = 5
const NOTHING: SctpSeen = { timeouts: 0, fastRecoveries: 0, stoodMaxMs: 0, timeoutsMs: [] }

/**
 * Counts what the real stack's sender does on a line that loses packets, for the rig of
 * `weak-link.heavy.spec.ts`. It changes nothing of what is sent.
 */
export class SctpWatch {
  private seen: SctpSeen = NOTHING
  private readonly senders = new Set<Sender>()

  /** @param forgets the stack takes a round trip and keeps none, as another version might. */
  constructor(private readonly forgets = false) {}

  /** The timeout each sender that is watched would wait now. */
  get waitsMs(): readonly number[] {
    return [...this.senders].map(({ rtt }) => Math.round(rtt.rto * 1000))
  }

  /** The counts since the last call. */
  take(): SctpSeen {
    const { seen } = this
    this.seen = NOTHING
    return seen
  }

  /** The same stack, whose connections are watched from the moment they have an association. */
  of(module: WeriftModule): WeriftModule {
    const watch = (peer: unknown): (() => void) => this.watch(peer)
    class WatchedPeer extends module.RTCPeerConnection {
      private stop: (() => void) | null = null

      override async setRemoteDescription(description: WeriftSessionDescription): Promise<void> {
        await super.setRemoteDescription(description)
        this.stop ??= watch(this)
      }

      override async close(): Promise<void> {
        this.stop?.()
        await super.close()
      }
    }
    return { ...module, RTCPeerConnection: WatchedPeer }
  }

  private add(more: Partial<SctpSeen>): void {
    this.seen = { ...this.seen, ...more }
  }

  private watch(peer: unknown): () => void {
    const association = peerInternalsOf(peer)?.sctp.association
    if (!isSender(association)) throw new Error('this stack has another sender')
    const { congestion, rtt, sender, outbound } = association
    this.senders.add(association)
    if (this.forgets) rtt.updateRto = () => undefined
    const expired = sender.timer3Expired.bind(sender)
    // As last looked at: when it runs out, the door has already set the next one.
    let waitMs = Math.round(rtt.rto * 1000)
    sender.timer3Expired = () => {
      this.add({
        timeouts: this.seen.timeouts + 1,
        timeoutsMs: [...this.seen.timeoutsMs, waitMs],
      })
      expired()
    }
    let confirmed = sender.lastSackedTsn
    let movedAt = performance.now()
    let recovering = false
    const timer = setInterval(() => {
      const now = performance.now()
      waitMs = Math.round(rtt.rto * 1000)
      if (sender.lastSackedTsn !== confirmed || outbound.flightSize === 0) {
        confirmed = sender.lastSackedTsn
        movedAt = now
      }
      this.add({ stoodMaxMs: Math.max(this.seen.stoodMaxMs, Math.round(now - movedAt)) })
      const isRecovering = congestion.fastRecoveryExit !== undefined
      if (isRecovering && !recovering) this.add({ fastRecoveries: this.seen.fastRecoveries + 1 })
      recovering = isRecovering
    }, LOOK_EVERY_MS)
    timer.unref()
    return () => {
      clearInterval(timer)
      this.senders.delete(association)
    }
  }
}
