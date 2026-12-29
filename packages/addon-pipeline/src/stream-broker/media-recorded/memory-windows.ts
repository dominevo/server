import { ScrubFragmentCache } from '../recorded/scrub-fragment-cache.js'
import { FULL_WINDOWS_PER_HUB, SMALL_WINDOW_BYTES } from './limits.js'

/** The memory one stream keeps its pictures in, until it is given back. */
export interface MemoryWindow {
  readonly cache: ScrubFragmentCache
  readonly isFull: boolean
  release(): void
}

/** The full windows of this hub. The first who ask get them, and one that is given back is free. */
export class MemoryWindows {
  private full = 0

  constructor(private readonly max = FULL_WINDOWS_PER_HUB) {}

  get taken(): number {
    return this.full
  }

  /** @param mayBeFull a viewer has one full window, whatever number of streams it opens. */
  take(mayBeFull: boolean): MemoryWindow {
    const isFull = mayBeFull && this.full < this.max
    if (isFull) this.full += 1
    let isHeld = true
    return {
      cache: isFull ? new ScrubFragmentCache() : new ScrubFragmentCache(SMALL_WINDOW_BYTES),
      isFull,
      release: () => {
        if (isFull && isHeld) this.full -= 1
        isHeld = false
      },
    }
  }
}
