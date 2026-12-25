import type { MediaAgeStep } from '@dominevo/types'
import { ACCESS_MAX_AGE_MS } from './block-set.js'
import { type LibraryDb, queryAll } from './db.js'
import { HeldRead } from './held-read.js'
import { AGE_LIMITS, AgeLimitRowSchema } from './rows.js'

/** A limit that is stored and cannot be read: never "no limit". */
export const UNREADABLE_LIMIT = 'unreadable'
type StoredLimit = MediaAgeStep | null | typeof UNREADABLE_LIMIT

export class AgeLimitUnreadableError extends Error {
  readonly code = 'age-limit-unreadable'
  constructor(userId: string) {
    super(`age-limit-unreadable: the age limit stored for ${userId} cannot be read`)
    this.name = 'AgeLimitUnreadableError'
  }
}

/** The highest age each person may see, held in memory like what is hidden from them (`BlockSet`). */
export class AgeLimits {
  private readonly limits: HeldRead<ReadonlyMap<string, StoredLimit>>

  constructor(
    private readonly db: LibraryDb,
    private readonly onInvalid: (message: string) => void,
    private readonly now: () => number,
  ) {
    this.limits = new HeldRead({
      version: () => db.versions.of(AGE_LIMITS),
      read: () => this.read(),
      now,
      maxAgeMs: ACCESS_MAX_AGE_MS,
    })
  }

  /** What is stored for `userId`; `null` without a limit. Throws when the limits cannot be read. */
  async stored(userId: string): Promise<StoredLimit> {
    return (await this.limits.current()).get(userId) ?? null
  }

  /** The limit `userId` is held to. Throws when it cannot be read, theirs alone included. */
  async of(userId: string): Promise<MediaAgeStep | null> {
    const stored = await this.stored(userId)
    if (stored === UNREADABLE_LIMIT) throw new AgeLimitUnreadableError(userId)
    return stored
  }

  async set(userId: string, maxAge: MediaAgeStep | null): Promise<void> {
    if (maxAge === null) await this.db.deleteWhere(AGE_LIMITS, { where: { userId } })
    else await this.db.upsertMany(AGE_LIMITS, ['userId'], [{ userId, maxAge, setAt: this.now() }])
  }

  private async read(): Promise<ReadonlyMap<string, StoredLimit>> {
    const limits = new Map<string, StoredLimit>()
    for (const row of await queryAll(this.db, AGE_LIMITS, 'userId')) {
      const parsed = AgeLimitRowSchema.safeParse(row)
      if (parsed.success) {
        limits.set(parsed.data.userId, parsed.data.maxAge)
        continue
      }
      this.onInvalid(parsed.error.message)
      const userId = row['userId']
      // Whose limit it is cannot be told either: nobody can be said to have none.
      if (typeof userId !== 'string') throw new Error('an age limit names no person')
      limits.set(userId, UNREADABLE_LIMIT)
    }
    return limits
  }
}
