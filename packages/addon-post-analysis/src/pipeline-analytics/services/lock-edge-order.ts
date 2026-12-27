/**
 * The edges of ONE lock reach the notification centre in the order they were seen (planning#1683).
 *
 * Each edge waits on its own for the operation that explains it (planning#1234) and for the
 * cameras' pictures, so a lock that locks right after it opened could be handed over first, and
 * the alarm would then hold it open. An edge with nothing before it waits for nobody.
 */

/** The longest an edge waits for the one before it: past it, late order is better than no edge. */
export const LOCK_EDGE_TURN_MS = 10_000

export interface LockEdgePlace {
  /** Every earlier edge of this lock was handed over (or given up on). Never rejects. */
  readonly turn: () => Promise<void>
  /** This edge was handed over, or will never be. */
  readonly leave: () => void
}

export class LockEdgeOrder {
  private readonly last = new Map<number, Promise<void>>()

  enter(deviceId: number): LockEdgePlace {
    const before = this.last.get(deviceId)
    let left: () => void = () => undefined
    const own = new Promise<void>((resolve) => {
      left = resolve
    })
    this.last.set(deviceId, own)
    return {
      turn: async () => {
        if (before === undefined) return
        let bound: ReturnType<typeof setTimeout> | undefined
        await Promise.race([
          before,
          new Promise<void>((resolve) => {
            bound = setTimeout(resolve, LOCK_EDGE_TURN_MS)
          }),
        ])
        clearTimeout(bound)
      },
      leave: () => {
        left()
        if (this.last.get(deviceId) === own) this.last.delete(deviceId)
      },
    }
  }
}
