/**
 * Once-per-episode logging for a condition that repeats on every poll or retry.
 *
 * An episode starts when the condition first holds for a key, changes when it holds for a
 * different reason, and ends when the key is seen healthy. A caller logs the start and the
 * change at its real level (with the reason and the device tag), the end at info, and every
 * repeat at debug. Nothing is hidden: the first line of an episode is always emitted.
 */

/** What one observation of a failing condition means for the log. */
export type EpisodeStep =
  | { readonly kind: 'started' }
  | { readonly kind: 'changed'; readonly previousReason: string }
  | { readonly kind: 'repeat' }

/** An episode that has just ended. */
export interface EndedEpisode {
  readonly reason: string
  readonly sinceMs: number
  readonly repeats: number
}

interface OpenEpisode {
  reason: string
  readonly sinceMs: number
  repeats: number
}

export class EpisodeTracker<K = string> {
  readonly #open = new Map<K, OpenEpisode>()

  constructor(private readonly now: () => number = Date.now) {}

  /** The condition holds for `key` with `reason`. */
  observe(key: K, reason: string): EpisodeStep {
    const open = this.#open.get(key)
    if (open === undefined) {
      this.#open.set(key, { reason, sinceMs: this.now(), repeats: 0 })
      return { kind: 'started' }
    }
    if (open.reason !== reason) {
      const previousReason = open.reason
      open.reason = reason
      return { kind: 'changed', previousReason }
    }
    open.repeats += 1
    return { kind: 'repeat' }
  }

  /** The condition no longer holds for `key`; the ended episode, or `null` when none was open. */
  end(key: K): EndedEpisode | null {
    const open = this.#open.get(key)
    if (open === undefined) return null
    this.#open.delete(key)
    return { reason: open.reason, sinceMs: this.now() - open.sinceMs, repeats: open.repeats }
  }

  isOpen(key: K): boolean {
    return this.#open.has(key)
  }
}
