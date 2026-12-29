import { ScrubFragmentCache } from '../recorded/scrub-fragment-cache.js'
import {
  FULL_WINDOWS_PER_CONNECTION,
  FULL_WINDOWS_PER_HUB,
  FULL_WINDOWS_PER_PERSON,
  SMALL_WINDOW_BYTES,
  SMALL_WINDOWS_PER_CONNECTION,
  SMALL_WINDOWS_PER_PERSON,
} from './limits.js'

export interface WindowOwner {
  readonly person: string
  readonly connection: string
}

/** The memory one stream keeps its pictures in, until it is given back. */
export interface MemoryWindow {
  readonly cache: ScrubFragmentCache
  readonly isFull: boolean
  release(): void
}

type Size = 'full' | 'small' | 'newest'

interface Held {
  readonly owner: WindowOwner
  readonly size: Size
}

const MAX = {
  full: { connection: FULL_WINDOWS_PER_CONNECTION, person: FULL_WINDOWS_PER_PERSON },
  small: { connection: SMALL_WINDOWS_PER_CONNECTION, person: SMALL_WINDOWS_PER_PERSON },
} as const

const CACHES: Readonly<Record<Size, () => ScrubFragmentCache>> = {
  full: () => new ScrubFragmentCache(),
  small: () => new ScrubFragmentCache(SMALL_WINDOW_BYTES, undefined, 1),
  // Reading needs the fragment it is at, and nothing else is kept.
  newest: () => new ScrubFragmentCache(0, 0, 1),
}

/**
 * The memory of the hub for recordings. The first who ask get the full windows, and one that is given
 * back is free. A person opens as many connections as they like, so both are counted: beyond a few
 * windows a stream keeps only the fragment it is at.
 */
export class MemoryWindows {
  private readonly held = new Set<Held>()

  constructor(private readonly fullOnHub = FULL_WINDOWS_PER_HUB) {}

  /** Full ones. */
  get taken(): number {
    return this.count('full', () => true)
  }

  take(owner: WindowOwner): MemoryWindow {
    const size = this.sizeFor(owner)
    const held: Held = { owner, size }
    this.held.add(held)
    return {
      cache: CACHES[size](),
      isFull: size === 'full',
      release: () => void this.held.delete(held),
    }
  }

  private sizeFor(owner: WindowOwner): Size {
    if (this.taken < this.fullOnHub && this.hasRoom('full', owner)) return 'full'
    return this.hasRoom('small', owner) ? 'small' : 'newest'
  }

  private hasRoom(size: 'full' | 'small', { person, connection }: WindowOwner): boolean {
    const max = MAX[size]
    return (
      this.count(size, (owner) => owner.connection === connection) < max.connection &&
      this.count(size, (owner) => owner.person === person) < max.person
    )
  }

  private count(size: Size, isOf: (owner: WindowOwner) => boolean): number {
    return [...this.held].filter((held) => held.size === size && isOf(held.owner)).length
  }
}
