/**
 * In which order the edges of ONE lock reach the notification centre (planning#1683).
 *
 * Each edge waits on its own for the operation that explains it (planning#1234) and for the
 * cameras' pictures, so a lock that locks right after it opened could be handed over first, and
 * the alarm would then hold it open. A locking therefore waits for the openings before it.
 *
 * An OPENING waits for no other edge: it is what the alarm must hear at once. A locking that it
 * went past is handed over later, marked as overtaken: the lock is open, whatever that edge says.
 */
import type { NcSensorRaised } from '@dominevo/types'

/**
 * The longest an opening holds back the lockings after it, from when it was seen: past it, late
 * order beats no edge, and a hung opening is waited for once, not by every locking after it.
 */
export const LOCK_EDGE_TURN_MS = 10_000

/** `overtaken`: a later opening of this lock was handed over before this locking. */
export type LockEdgeTurn = 'in-order' | 'overtaken'

export interface LockEdgePlace {
  /** This edge may be handed over now, and is: ask right before doing it. Never rejects. */
  readonly turn: () => Promise<LockEdgeTurn>
  /** This edge was handed over, or will never be. */
  readonly leave: () => void
}

export class LockEdgeOrder {
  private seen = 0
  /** Per lock, the openings not handed over yet. */
  private readonly openings = new Map<number, Promise<void>>()
  /** Per lock, the newest opening handed over. */
  private readonly opened = new Map<number, number>()

  /** `raised`: does this edge open the lock (`true`), lock it (`false`), or neither. */
  enter(deviceId: number, raised: NcSensorRaised | undefined): LockEdgePlace {
    this.seen += 1
    const order = this.seen
    if (raised === true) return this.enterOpening(deviceId, order)
    const before = raised === false ? this.openings.get(deviceId) : undefined
    return {
      turn: async () => {
        await before
        const overtaken = raised === false && (this.opened.get(deviceId) ?? 0) > order
        return overtaken ? 'overtaken' : 'in-order'
      },
      leave: () => undefined,
    }
  }

  private enterOpening(deviceId: number, order: number): LockEdgePlace {
    let left: () => void = () => undefined
    const own = new Promise<void>((resolve) => {
      const bound = setTimeout(resolve, LOCK_EDGE_TURN_MS)
      bound.unref?.()
      left = () => {
        clearTimeout(bound)
        resolve()
      }
    })
    const pending = Promise.all([this.openings.get(deviceId), own]).then(() => {
      if (this.openings.get(deviceId) === pending) this.openings.delete(deviceId)
    })
    this.openings.set(deviceId, pending)
    return {
      turn: () => {
        this.opened.set(deviceId, Math.max(order, this.opened.get(deviceId) ?? 0))
        return Promise.resolve('in-order')
      },
      leave: left,
    }
  }
}
