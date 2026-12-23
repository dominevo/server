/**
 * Once-per-episode logging for a condition that repeats on every poll or retry.
 *
 * An episode starts when the condition first holds for a key, changes when it holds for a
 * different reason, and ends when the key is seen healthy. A caller logs the start and the
 * change at its real level (with the reason and the device tag), the end at info, and every
 * repeat at debug. Nothing is hidden: the first line of an episode is always emitted, and a
 * failure that outlasts {@link EPISODE_RENOTIFY_MS} is said again (`continuing`), decided when
 * the next failure is reported — no timer.
 */

/** How long a failure may last before it is said again at the level of its start. */
export const EPISODE_RENOTIFY_MS = 6 * 60 * 60 * 1000

/** What one observation of a failing condition means for the log. */
export type EpisodeStep =
  | { readonly kind: 'started' }
  | { readonly kind: 'changed'; readonly previousReason: string }
  | { readonly kind: 'repeat' }
  /** A repeat after {@link EPISODE_RENOTIFY_MS} without a line: say it again, with how long. */
  | { readonly kind: 'continuing'; readonly durationMs: number; readonly repeats: number }

/** An episode that has just ended. */
export interface EndedEpisode {
  readonly reason: string
  readonly durationMs: number
  readonly repeats: number
}

interface OpenEpisode {
  reason: string
  readonly startedAtMs: number
  /** When the episode last produced a line above debug. */
  saidAtMs: number
  repeats: number
}

export class EpisodeTracker<K = string> {
  readonly #open = new Map<K, OpenEpisode>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly renotifyAfterMs: number = EPISODE_RENOTIFY_MS,
  ) {}

  /** The condition holds for `key` with `reason`. */
  observe(key: K, reason: string): EpisodeStep {
    const open = this.#open.get(key)
    if (open === undefined) {
      const at = this.now()
      this.#open.set(key, { reason, startedAtMs: at, saidAtMs: at, repeats: 0 })
      return { kind: 'started' }
    }
    if (open.reason !== reason) {
      const previousReason = open.reason
      open.reason = reason
      open.saidAtMs = this.now()
      return { kind: 'changed', previousReason }
    }
    open.repeats += 1
    const at = this.now()
    if (at - open.saidAtMs >= this.renotifyAfterMs) {
      open.saidAtMs = at
      return { kind: 'continuing', durationMs: at - open.startedAtMs, repeats: open.repeats }
    }
    return { kind: 'repeat' }
  }

  /** The condition no longer holds for `key`; the ended episode, or `null` when none was open. */
  end(key: K): EndedEpisode | null {
    const open = this.#open.get(key)
    if (open === undefined) return null
    this.#open.delete(key)
    return { reason: open.reason, durationMs: this.now() - open.startedAtMs, repeats: open.repeats }
  }

  isOpen(key: K): boolean {
    return this.#open.has(key)
  }
}
