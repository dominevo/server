/**
 * The names of a lock's users, as the lock itself holds them (D224: kept fresh in the
 * addon that owns the device; no consumer keeps a second copy).
 *
 * A lock operation names a user SLOT. Its name is read from the lock with one
 * `GetUser(userIndex)` - never in line with the operation, because a battery lock is
 * slow to answer and a fire must not wait for it (planning#793). So a lookup is:
 *
 * - a hit answers at once;
 * - a miss answers `null` at once and starts ONE background lookup, serialised behind
 *   any other, whose answer fills the cache for the NEXT operation;
 * - a lookup that failed is not retried before {@link FAILED_RETRY_MS} (a lock without a
 *   user table, a sleeping node): no retry storm;
 * - a `LockUserChange` drops the entry (or all of them), so a rename is picked up.
 */

/** A failed lookup of a user is not asked again for this long. */
export const FAILED_RETRY_MS = 30 * 60_000

/** Ask the lock for one user's name; `null` when the user has none. Throws when it cannot answer. */
export type LockUserLookup = (userIndex: number) => Promise<string | null>

/** One slot of the lock's table, as a complete walk read it. */
export interface LockUserNameEntry {
  readonly userIndex: number
  readonly name: string | null
}

export interface LockUserNameCacheDeps {
  readonly lookup: LockUserLookup
  readonly now?: () => number
  /** A lookup that threw, or answered nothing usable. */
  readonly onFailure: (userIndex: number, error: string) => void
  /** A lookup that filled the cache (never carries more than the index). */
  readonly onResolved?: (userIndex: number, named: boolean) => void
}

export class LockUserNameCache {
  /** `string` = the lock's name for the slot; `null` = looked up, the slot has no name. */
  private readonly names = new Map<number, string | null>()
  private readonly failedAt = new Map<number, number>()
  private readonly queued = new Set<number>()
  /** Bumped by every invalidation: an answer that was in flight across one is discarded. */
  private epoch = 0
  private tail: Promise<void> = Promise.resolve()

  constructor(private readonly deps: LockUserNameCacheDeps) {}

  /** The cached name, or `null` now; a miss starts at most one background lookup. */
  nameFor(userIndex: number): string | null {
    if (this.names.has(userIndex)) return this.names.get(userIndex) ?? null
    this.fetchInBackground(userIndex)
    return null
  }

  /** What is known now, without asking the lock. */
  peek(userIndex: number): string | null {
    return this.names.get(userIndex) ?? null
  }

  /** The whole table was read: its names replace what was known, and nothing is asked again. */
  seed(users: readonly LockUserNameEntry[]): void {
    this.invalidate(null)
    for (const { userIndex, name } of users) this.names.set(userIndex, name)
  }

  /** The lock's user table changed: forget one slot (`null` = all of them). */
  invalidate(userIndex: number | null): void {
    this.epoch += 1
    if (userIndex === null) {
      this.names.clear()
      this.failedAt.clear()
      return
    }
    this.names.delete(userIndex)
    this.failedAt.delete(userIndex)
  }

  /** Every started lookup has ended. */
  settled(): Promise<void> {
    return this.tail
  }

  private fetchInBackground(userIndex: number): void {
    if (this.queued.has(userIndex)) return
    const failed = this.failedAt.get(userIndex)
    const now = (this.deps.now ?? Date.now)()
    if (failed !== undefined && now - failed >= 0 && now - failed < FAILED_RETRY_MS) return
    this.queued.add(userIndex)
    this.tail = this.tail.then(async () => {
      const startedAt = this.epoch
      try {
        const name = await this.deps.lookup(userIndex)
        if (this.epoch === startedAt) {
          this.names.set(userIndex, name)
          this.failedAt.delete(userIndex)
        }
        this.deps.onResolved?.(userIndex, name !== null)
      } catch (err: unknown) {
        this.failedAt.set(userIndex, (this.deps.now ?? Date.now)())
        this.deps.onFailure(userIndex, err instanceof Error ? err.message : String(err))
      } finally {
        this.queued.delete(userIndex)
      }
    })
  }
}

/** The name out of a `GetUser` response; `null` for an empty or absent one. */
export function userNameOfResponse(response: unknown): string | null {
  if (typeof response !== 'object' || response === null) return null
  const name: unknown = Reflect.get(response, 'userName')
  return typeof name === 'string' && name.trim().length > 0 ? name.trim() : null
}
