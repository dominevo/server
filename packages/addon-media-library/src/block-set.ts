import { type LibraryDb, queryAll } from './db.js'
import { HeldRead } from './held-read.js'
import { BLOCKS, BlockRowSchema } from './rows.js'

/** Something is hidden from this person and the row does not say what. */
const UNREADABLE_BLOCKS = 'unreadable'
type HiddenByUser = ReadonlyMap<string, ReadonlySet<string> | typeof UNREADABLE_BLOCKS>

const NOTHING: ReadonlySet<string> = new Set()

export class BlocksUnreadableError extends Error {
  readonly code = 'blocks-unreadable'
  constructor(userId: string) {
    super(`blocks-unreadable: a title hidden from ${userId} cannot be read`)
    this.name = 'BlocksUnreadableError'
  }
}

/** The longest a choice of an administrator that this process did not see written goes unnoticed. */
export const ACCESS_MAX_AGE_MS = 30_000

/**
 * What each person may not see, held in memory: a player asks for the bytes of one film hundreds of
 * times, and the store is another process. Read whole (an admin writes these rows by hand, so they
 * are few) and read again once the collection was written, which `db.versions` counts for every
 * writer. A read that fails throws: "could not be read" is never "nothing hidden". So does a row that
 * does not say which title it hides, for its person alone.
 */
export class BlockSet {
  private readonly hidden: HeldRead<HiddenByUser>

  constructor(
    private readonly db: LibraryDb,
    private readonly onInvalid: (message: string) => void,
    now: () => number,
  ) {
    this.hidden = new HeldRead({
      version: () => db.versions.of(BLOCKS),
      read: () => this.read(),
      now,
      maxAgeMs: ACCESS_MAX_AGE_MS,
    })
  }

  /** The ids of the top-level items hidden from `userId`. Throws when they cannot be read. */
  async of(userId: string): Promise<ReadonlySet<string>> {
    const hidden = (await this.hidden.current()).get(userId) ?? NOTHING
    if (hidden === UNREADABLE_BLOCKS) throw new BlocksUnreadableError(userId)
    return hidden
  }

  private async read(): Promise<HiddenByUser> {
    const hidden = new Map<string, Set<string>>()
    const unreadable = new Set<string>()
    for (const row of await queryAll(this.db, BLOCKS, 'itemId')) {
      const parsed = BlockRowSchema.safeParse(row)
      if (parsed.success) {
        const ofUser = hidden.get(parsed.data.userId) ?? new Set<string>()
        ofUser.add(parsed.data.itemId)
        hidden.set(parsed.data.userId, ofUser)
        continue
      }
      this.onInvalid(parsed.error.message)
      const userId = row['userId']
      // From whom it is hidden cannot be told either: nobody can be said to see everything.
      if (typeof userId !== 'string') throw new Error('a hidden title names no person')
      unreadable.add(userId)
    }
    const out = new Map<string, ReadonlySet<string> | typeof UNREADABLE_BLOCKS>(hidden)
    for (const userId of unreadable) out.set(userId, UNREADABLE_BLOCKS)
    return out
  }
}
