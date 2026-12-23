/**
 * The swap gate: the in-memory state of "this addon folder is being replaced
 * right now".
 *
 * Whoever replaces an addon folder (`swapAddonDir`) holds a ticket for the
 * folder across the renames; whoever starts a runner from that folder awaits
 * {@link AddonSwapGate.whenSettled} first, so a runner never launches into the
 * gap where its `package.json` is not there (planning#1449). The boot check
 * reads {@link AddonSwapGate.isSwapping} to report such a runner as updating
 * instead of judging it.
 *
 * Pure state, no timers: a swap is two renames, and `end()` runs in the
 * swapper's `finally`, so a failed swap releases its waiters too (D3).
 */
import * as path from 'node:path'

/** Handle returned by `begin`; `end()` is idempotent. */
export interface AddonSwapTicket {
  end(): void
}

interface OpenSwap {
  count: number
  readonly settled: Promise<void>
  release: () => void
}

export class AddonSwapGate {
  private readonly open = new Map<string, OpenSwap>()
  private readonly listeners = new Set<() => void>()

  private static key(dir: string): string {
    return path.resolve(dir)
  }

  /** Mark `dir` as being replaced. Overlapping swaps of one folder nest. */
  begin(dir: string): AddonSwapTicket {
    const key = AddonSwapGate.key(dir)
    let entry = this.open.get(key)
    if (entry === undefined) {
      let release: () => void = () => undefined
      const settled = new Promise<void>((resolve) => {
        release = resolve
      })
      entry = { count: 0, settled, release }
      this.open.set(key, entry)
    }
    entry.count += 1
    this.notify()
    let ended = false
    return {
      end: () => {
        if (ended) return
        ended = true
        const current = this.open.get(key)
        if (current === undefined) return
        current.count -= 1
        if (current.count > 0) return
        this.open.delete(key)
        current.release()
        this.notify()
      },
    }
  }

  isSwapping(dir: string): boolean {
    return this.open.has(AddonSwapGate.key(dir))
  }

  /** Resolves once no swap of `dir` is open; immediately when none is. */
  whenSettled(dir: string): Promise<void> {
    return this.open.get(AddonSwapGate.key(dir))?.settled ?? Promise.resolve()
  }

  /** Resolves once none of `dirs` is being swapped. */
  async whenAllSettled(dirs: readonly string[]): Promise<void> {
    for (const dir of dirs) {
      // A swap that opens while we wait on an earlier dir is caught by the loop condition.
      while (this.isSwapping(dir)) await this.whenSettled(dir)
    }
  }

  /** Called when a swap opens or settles. Returns the unsubscribe. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        // A listener never breaks a swap.
      }
    }
  }
}

/** The process-wide gate: installer and process service share one process. */
export const addonSwapGate: AddonSwapGate = new AddonSwapGate()
