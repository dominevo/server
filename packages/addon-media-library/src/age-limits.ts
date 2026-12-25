import type { MediaAgeStep } from '@dominevo/types'
import { ACCESS_MAX_AGE_MS } from './block-set.js'
import { type DbData, type LibraryDb, queryAll } from './db.js'
import { HeldRead } from './held-read.js'
import { AGE_LIMITS, AgeLimitRowSchema } from './rows.js'
import type { AgeLimit } from './visibility.js'

/** A limit that is stored and cannot be read: never "no limit". */
export const UNREADABLE_LIMIT = 'unreadable'
type StoredLimit = AgeLimit | typeof UNREADABLE_LIMIT

const NO_LIMIT: AgeLimit = { maxAge: null, showUnrated: false }

/** The fields to set; one left out keeps what is stored. */
export interface AgeLimitPatch {
  readonly maxAge?: MediaAgeStep | null | undefined
  readonly showUnrated?: boolean | undefined
}

export class AgeLimitUnreadableError extends Error {
  readonly code = 'age-limit-unreadable'
  constructor(userId: string) {
    super(`age-limit-unreadable: the age limit stored for ${userId} cannot be read`)
    this.name = 'AgeLimitUnreadableError'
  }
}

/** The stored limit alone, or a refusal: writing the switch must not turn an unreadable limit into none. */
function storedMaxAge(userId: string, row: DbData | undefined): MediaAgeStep | null {
  if (row === undefined) return null
  const parsed = AgeLimitRowSchema.shape.maxAge.safeParse(row['maxAge'])
  if (!parsed.success) throw new AgeLimitUnreadableError(userId)
  return parsed.data
}

/** The age limit of each person, held in memory like what is hidden from them (`BlockSet`). */
export class AgeLimits {
  private readonly limits: HeldRead<ReadonlyMap<string, StoredLimit>>
  private writing: Promise<void> = Promise.resolve()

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

  /** What is stored for `userId`. Throws when the limits cannot be read. */
  async stored(userId: string): Promise<StoredLimit> {
    return (await this.limits.current()).get(userId) ?? NO_LIMIT
  }

  /** The limit `userId` is held to. Throws when it cannot be read, theirs alone included. */
  async of(userId: string): Promise<AgeLimit> {
    const stored = await this.stored(userId)
    if (stored === UNREADABLE_LIMIT) throw new AgeLimitUnreadableError(userId)
    return stored
  }

  /**
   * Write the fields `patch` names and keep the other one as it is stored. One write at a time: two
   * that overlap would each put back what the other changed. Answers what is stored now.
   */
  set(userId: string, patch: AgeLimitPatch): Promise<AgeLimit> {
    const next = this.writing.then(() => this.write(userId, patch))
    // The next writer waits for this one and does not fail with it; this caller gets the failure.
    this.writing = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  private async write(userId: string, patch: AgeLimitPatch): Promise<AgeLimit> {
    // From the store and not from memory: what is kept must be what is there.
    const [row] = await this.db.query(AGE_LIMITS, { where: { userId }, limit: 1 })
    const maxAge = patch.maxAge === undefined ? storedMaxAge(userId, row) : patch.maxAge
    // A stored switch that cannot be read is off: that shows less, never more.
    const showUnrated = patch.showUnrated ?? row?.['showUnrated'] === true
    if (maxAge === null && !showUnrated) {
      await this.db.deleteWhere(AGE_LIMITS, { where: { userId } })
      return NO_LIMIT
    }
    await this.db.upsertMany(
      AGE_LIMITS,
      ['userId'],
      [{ userId, maxAge, showUnrated, setAt: this.now() }],
    )
    return { maxAge, showUnrated }
  }

  private async read(): Promise<ReadonlyMap<string, StoredLimit>> {
    const limits = new Map<string, StoredLimit>()
    for (const row of await queryAll(this.db, AGE_LIMITS, 'userId')) {
      const parsed = AgeLimitRowSchema.safeParse(row)
      if (parsed.success) {
        const { maxAge, showUnrated } = parsed.data
        limits.set(parsed.data.userId, { maxAge, showUnrated })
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
